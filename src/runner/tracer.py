import ast
import sys
import json
import math
import types
import builtins
from collections import deque
from itertools import islice

MAX_STEPS = 5000
MAX_ITEMS = 100
MAX_OBJECTS = 400
MAX_STR = 200
USER_FILE = "<user>"
CO_OPTIMIZED = 0x1

HIDDEN_TYPES = (
    types.ModuleType,
    types.FunctionType,
    types.BuiltinFunctionType,
    types.MethodType,
    type,
)


class StepLimit(BaseException):
    pass


class Output:
    def __init__(self):
        self.parts = []
        self.size = 0

    def write(self, s):
        s = str(s)
        self.parts.append(s)
        self.size += len(s)
        return len(s)

    def flush(self):
        pass

    def value(self):
        return "".join(self.parts)


def short_repr(v):
    try:
        r = repr(v)
    except Exception:
        r = "<%s>" % type(v).__name__
    return r if len(r) <= MAX_STR else r[:MAX_STR] + "..."


def is_container(v):
    if isinstance(v, (list, tuple, dict, set, frozenset, deque)):
        return True
    if isinstance(v, HIDDEN_TYPES):
        return False
    t = type(v)
    return t.__module__ == "__main__" and (hasattr(v, "__dict__") or hasattr(t, "__slots__"))


def sort_key(v):
    return (type(v).__name__, repr(v))


class Tracer:
    def __init__(self):
        self.steps = []
        self.ids = {}
        self.keep = []
        self.pending = {}
        self.raising = set()
        self.last_exc = None
        self.out = Output()
        self.limit_hit = False
        self.stmt_start = {}
        self.raw = {}

    def index_statements(self, code):
        try:
            tree = ast.parse(code)
        except SyntaxError:
            return
        for node in ast.walk(tree):
            if isinstance(node, ast.stmt):
                end = getattr(node, "end_lineno", node.lineno) or node.lineno
                for l in range(node.lineno, end + 1):
                    cur = self.stmt_start.get(l)
                    if cur is None or cur <= node.lineno:
                        self.stmt_start[l] = node.lineno

    def ref(self, obj):
        n = self.ids.get(id(obj))
        if n is None:
            n = len(self.ids) + 1
            self.ids[id(obj)] = n
            self.keep.append(obj)
        return "#%d" % n

    def encode(self, v, objects, todo):
        if v is None or isinstance(v, bool):
            return v
        if isinstance(v, int):
            if -(2 ** 53) < v < 2 ** 53:
                return int(v)
            return {"repr": short_repr(v)}
        if isinstance(v, float):
            return float(v) if math.isfinite(v) else {"repr": repr(v)}
        if isinstance(v, str):
            return str(v) if len(v) <= MAX_STR else v[:MAX_STR] + "..."
        if is_container(v):
            r = self.ref(v)
            if r not in objects:
                todo.append(v)
            return {"ref": r}
        return {"repr": short_repr(v)}

    def describe(self, v, objects, todo):
        enc = lambda x: self.encode(x, objects, todo)
        if isinstance(v, dict):
            d = {"type": "dict", "entries": [[enc(k), enc(x)] for k, x in islice(v.items(), MAX_ITEMS)]}
        elif isinstance(v, (list, deque)):
            d = {"type": "list", "items": [enc(x) for x in islice(v, MAX_ITEMS)]}
        elif isinstance(v, tuple):
            d = {"type": "tuple", "items": [enc(x) for x in v[:MAX_ITEMS]]}
        elif isinstance(v, (set, frozenset)):
            try:
                items = sorted(v)
            except TypeError:
                items = sorted(v, key=sort_key)
            d = {"type": "set", "items": [enc(x) for x in items[:MAX_ITEMS]]}
        else:
            attrs = {}
            for k, x in list(getattr(v, "__dict__", {}).items()):
                if not k.startswith("__"):
                    attrs[k] = enc(x)
            for k in getattr(type(v), "__slots__", ()):
                if hasattr(v, k):
                    attrs[k] = enc(getattr(v, k))
            return {"type": "obj", "cls": type(v).__name__, "attrs": attrs}
        if len(v) > MAX_ITEMS:
            d["len"] = len(v)
        cls = type(v).__name__
        if cls not in ("dict", "list", "tuple", "set"):
            d["cls"] = cls
        return d

    def record(self, frame, line, event, ret=None, has_ret=False, exc=None):
        if len(self.steps) >= MAX_STEPS:
            self.limit_hit = True
            raise StepLimit()
        frames = []
        f = frame
        while f is not None:
            if f.f_code.co_filename == USER_FILE:
                frames.append(f)
            f = f.f_back
        frames.reverse()

        objects = {}
        todo = deque()
        stack = []
        for f in frames:
            module = f.f_code.co_name == "<module>"
            ns = f.f_globals if module else f.f_locals
            vs = {}
            for name, val in list(ns.items()):
                if name.startswith("__") or isinstance(val, HIDDEN_TYPES):
                    continue
                vs[name] = self.encode(val, objects, todo)
            stack.append({"fn": f.f_code.co_name, "line": f.f_lineno, "vars": vs})
        stack[-1]["line"] = line

        step = {
            "line": line,
            "event": event,
            "fn": frame.f_code.co_name,
            "vars": stack[-1]["vars"],
            "stack": stack,
            "out": self.out.size,
        }
        if has_ret:
            step["ret"] = self.encode(ret, objects, todo)
        if exc is not None:
            step["exc"] = {"type": type(exc).__name__, "msg": str(exc)}

        while todo and len(objects) < MAX_OBJECTS:
            v = todo.popleft()
            r = self.ref(v)
            if r in objects:
                continue
            objects[r] = {}
            objects[r] = self.describe(v, objects, todo)
        step["objects"] = objects
        self.steps.append(step)

    def global_trace(self, frame, event, arg):
        code = frame.f_code
        if code.co_filename != USER_FILE:
            return None
        if code.co_name != "<module>" and not code.co_flags & CO_OPTIMIZED:
            return None
        return self.local_trace(frame, event, arg)

    def local_trace(self, frame, event, arg):
        if self.limit_hit:
            raise StepLimit()
        module = frame.f_code.co_name == "<module>"
        if event == "call":
            if not module:
                self.record(frame, frame.f_lineno, "call")
            self.pending[frame] = None
        elif event == "line":
            self.raising.discard(frame)
            prev = self.pending.get(frame)
            line = frame.f_lineno
            start = self.stmt_start.get(line, line)
            last_raw = self.raw.get(frame)
            self.raw[frame] = line
            if start == prev and (start != line or last_raw != line):
                return self.local_trace
            if prev is not None:
                self.record(frame, prev, "line")
            self.pending[frame] = start
        elif event == "return":
            prev = self.pending.pop(frame, None)
            self.raw.pop(frame, None)
            if frame in self.raising:
                self.raising.discard(frame)
            elif module:
                if prev is not None:
                    self.record(frame, prev, "line")
            else:
                self.record(frame, prev or frame.f_lineno, "return", ret=arg, has_ret=True)
        elif event == "exception":
            exc = arg[1]
            self.raising.add(frame)
            self.pending[frame] = None
            if exc is not self.last_exc and not isinstance(exc, StepLimit):
                self.last_exc = exc
                self.record(frame, frame.f_lineno, "exception", exc=exc)
        return self.local_trace


def error_line(exc):
    line = 0
    tb = exc.__traceback__
    while tb is not None:
        if tb.tb_frame.f_code.co_filename == USER_FILE:
            line = tb.tb_lineno
        tb = tb.tb_next
    return line


def make_input(lines, out):
    it = iter(lines)

    def fake_input(prompt=""):
        out.write(str(prompt))
        try:
            value = next(it)
        except StopIteration:
            raise EOFError("input() ran out of lines. Add more lines in the Input box.")
        out.write(value + "\n")
        return value

    return fake_input


def run(code, stdin=""):
    t = Tracer()
    result = {"steps": t.steps, "output": "", "error": None}
    try:
        compiled = compile(code, USER_FILE, "exec")
    except SyntaxError as e:
        result["error"] = {"type": type(e).__name__, "msg": e.msg, "line": e.lineno or 0}
        return json.dumps(result)

    t.index_statements(code)
    user_builtins = dict(builtins.__dict__)
    user_builtins["input"] = make_input(stdin.splitlines(), t.out)
    ns = {"__name__": "__main__", "__builtins__": user_builtins}

    old_out, old_err = sys.stdout, sys.stderr
    sys.stdout = sys.stderr = t.out
    sys.settrace(t.global_trace)
    try:
        exec(compiled, ns)
    except StepLimit:
        line = t.steps[-1]["line"] if t.steps else 0
        result["error"] = {"type": "StepLimit", "msg": "Stopped after %d steps" % MAX_STEPS, "line": line}
    except SystemExit as e:
        if e.code not in (None, 0):
            result["error"] = {"type": "SystemExit", "msg": str(e.code), "line": error_line(e)}
    except BaseException as e:
        result["error"] = {"type": type(e).__name__, "msg": str(e), "line": error_line(e)}
    finally:
        sys.settrace(None)
        sys.stdout, sys.stderr = old_out, old_err

    result["output"] = t.out.value()
    return json.dumps(result)
