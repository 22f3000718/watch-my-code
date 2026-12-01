import ast
import copy
import json
import random
import sys
import time

LEN_RANGE = (0, 8)
VAL_RANGE = (-5, 5)
ABSENT = 999  # outside VAL_RANGE so it is never accidentally present in a generated list
MAX_LINES_PER_CALL = 5000
MAX_INPUTS = 300
TIME_BUDGET = 2.0
DEFAULT_SEED = 0


def detect_target(code, force_kind=None):
    try:
        tree = ast.parse(code)
    except SyntaxError:
        return None

    defined = {node.name for node in tree.body if isinstance(node, ast.FunctionDef)}
    if not defined:
        return None

    target = None
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            continue
        for sub in ast.walk(node):
            if isinstance(sub, ast.Call) and isinstance(sub.func, ast.Name) and sub.func.id in defined:
                target = sub
    if target is None:
        return None

    if force_kind in ("sort", "search"):
        return {"name": target.func.id, "kind": force_kind}

    if target.keywords or any(isinstance(a, ast.Starred) for a in target.args):
        return None
    nargs = len(target.args)
    if nargs == 1:
        kind = "sort"
    elif nargs == 2:
        kind = "search"
    else:
        return None
    return {"name": target.func.id, "kind": kind}


def _base_lists():
    return [
        [],
        [3],
        [2, 2],
        [1, 2, 3, 4, 5],
        [5, 4, 3, 2, 1],
        [4, 4, 4, 4, 4],
        [-3, -1, -5, 0, 2],
    ]


def _fixed_sort_cases():
    return [(list(b),) for b in _base_lists()]


def _fixed_search_cases():
    cases = []
    for b in _base_lists():
        arr = sorted(b)
        if not arr:
            cases.append((arr, 0))
            continue
        cases.append((list(arr), arr[len(arr) // 2]))
        cases.append((list(arr), ABSENT))
    return cases


def generate_inputs(kind, seed):
    if kind == "sort":
        for case in _fixed_sort_cases():
            yield case
    elif kind == "search":
        for case in _fixed_search_cases():
            yield case
    else:
        raise ValueError("unknown kind: %r" % kind)

    rng = random.Random(seed)
    while True:
        n = rng.randint(*LEN_RANGE)
        values = [rng.randint(*VAL_RANGE) for _ in range(n)]
        if kind == "sort":
            yield (values,)
        else:
            arr = sorted(values)
            if arr and rng.random() < 0.5:
                target = rng.choice(arr)
            else:
                target = rng.randint(*VAL_RANGE)
            yield (arr, target)


class _Stuck(BaseException):
    pass


def _limited_call(func, args):
    count = [0]
    stuck = [False]

    def tracer(frame, event, arg):
        if stuck[0]:
            raise _Stuck()
        if event == "line":
            count[0] += 1
            if count[0] > MAX_LINES_PER_CALL:
                stuck[0] = True
                raise _Stuck()
        return tracer

    old = sys.gettrace()
    sys.settrace(tracer)
    try:
        return func(*args)
    finally:
        sys.settrace(old)


def check(kind, func, args):
    call_args = [copy.deepcopy(a) for a in args]
    try:
        ret = _limited_call(func, call_args)
    except _Stuck:
        return ("fail", "never finished")
    except Exception as e:
        return ("fail", "crashed: %s" % type(e).__name__)

    if kind == "sort":
        expected = sorted(args[0])
        actual = ret if ret is not None else call_args[0]
        return ("pass", None) if actual == expected else ("fail", "wrong result")

    if kind == "search":
        arr, target = args
        matches = [i for i, v in enumerate(arr) if v == target]
        if matches:
            ok = isinstance(ret, int) and not isinstance(ret, bool) and 0 <= ret < len(arr) and arr[ret] == target
        else:
            ok = ret in (-1, None, False)
        return ("pass", None) if ok else ("fail", "wrong result")

    raise ValueError("unknown kind: %r" % kind)


def shrink(kind, func, failing_args):
    arr = list(failing_args[0])
    rest = tuple(failing_args[1:])

    def fails(candidate):
        return check(kind, func, (candidate,) + rest)[0] == "fail"

    changed = True
    while changed:
        changed = False
        for i in range(len(arr)):
            candidate = arr[:i] + arr[i + 1:]
            if fails(candidate):
                arr = candidate
                changed = True
                break

    changed = True
    while changed:
        changed = False
        for i in range(len(arr)):
            v = arr[i]
            if v == 0:
                continue
            candidate = list(arr)
            candidate[i] = v - 1 if v > 0 else v + 1
            if kind == "search" and candidate != sorted(candidate):
                continue
            if fails(candidate):
                arr = candidate
                changed = True
                break

    return (arr,) + rest


def _input_repr(kind, args):
    if kind == "sort":
        return repr(args[0])
    arr, target = args
    return "%s, target %r" % (repr(arr), target)


def _describe(kind, func, args, reason):
    where = _input_repr(kind, args)
    if reason == "never finished":
        return "Breaks on %s: never finished (infinite loop)" % where
    if reason.startswith("crashed"):
        return "Breaks on %s: %s" % (where, reason)

    call_args = [copy.deepcopy(a) for a in args]
    try:
        ret = _limited_call(func, call_args)
    except _Stuck:
        return "Breaks on %s: never finished (infinite loop)" % where
    except Exception as e:
        return "Breaks on %s: crashed: %s" % (where, type(e).__name__)

    if kind == "sort":
        expected = sorted(args[0])
        actual = ret if ret is not None else call_args[0]
        return "Breaks on %s: returned %s instead of %s" % (where, repr(actual), repr(expected))

    arr, target = args
    matches = [i for i, v in enumerate(arr) if v == target]
    expected_desc = "an index for %r" % (target,) if matches else "not found (-1, None, or False)"
    return "Breaks on %s: returned %r instead of %s" % (where, ret, expected_desc)


def replay_source(code, name, args):
    tree = ast.parse(code)
    keep = [n for n in tree.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Import, ast.ImportFrom))]
    module = ast.Module(body=keep, type_ignores=[])
    ast.fix_missing_locations(module)
    src = ast.unparse(module)
    call = "%s(%s)" % (name, ", ".join(repr(a) for a in args))
    return src + "\n\n" + call + "\n"


def hunt(code, force_kind=None):
    target = detect_target(code, force_kind=force_kind)
    if target is None:
        return {"status": "unsure"}

    ns = {"__name__": "__main__"}
    try:
        exec(compile(code, "<hunt>", "exec"), ns)
    except Exception:
        return {"status": "unsure"}
    func = ns.get(target["name"])
    if not callable(func):
        return {"status": "unsure"}

    best = None
    tested = 0
    start = time.time()
    for i, args in enumerate(generate_inputs(target["kind"], DEFAULT_SEED)):
        if i >= MAX_INPUTS or time.time() - start > TIME_BUDGET:
            break
        tested = i + 1
        status, reason = check(target["kind"], func, args)
        if status != "fail":
            continue
        size = len(args[0])
        if best is None or size < best[0]:
            best = (size, args, reason)
            if size == 0:
                break
    if best is None:
        return {"status": "pass", "tested": tested}

    _, original, reason = best
    shrunk = shrink(target["kind"], func, original)
    shrunk_status, shrunk_reason = check(target["kind"], func, shrunk)
    if shrunk_status == "fail":
        reason = shrunk_reason
    return {
        "status": "fail",
        "name": target["name"],
        "kind": target["kind"],
        "original": original,
        "shrunk": shrunk,
        "reason": reason,
        "message": _describe(target["kind"], func, shrunk, reason),
        "replay": replay_source(code, target["name"], shrunk),
    }


def hunt_json(code, force_kind=None):
    return json.dumps(hunt(code, force_kind=force_kind))
