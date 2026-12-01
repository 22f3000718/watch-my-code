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


def _run(kind, func, args):
    call_args = [copy.deepcopy(a) for a in args]
    try:
        ret = _limited_call(func, call_args)
    except _Stuck:
        return "fail", "never finished", None
    except Exception as e:
        return "fail", "crashed: %s" % type(e).__name__, None

    if kind == "sort":
        expected = sorted(args[0])
        actual = ret if ret is not None else call_args[0]
        ok = actual == expected
        return ("pass" if ok else "fail"), (None if ok else "wrong result"), actual

    if kind == "search":
        arr, target = args
        matches = [i for i, v in enumerate(arr) if v == target]
        if matches:
            ok = isinstance(ret, int) and not isinstance(ret, bool) and 0 <= ret < len(arr) and arr[ret] == target
        else:
            ok = ret in (-1, None, False)
        return ("pass" if ok else "fail"), (None if ok else "wrong result"), ret

    raise ValueError("unknown kind: %r" % kind)


def check(kind, func, args):
    status, reason, _ = _run(kind, func, args)
    return status, reason


def _closest_nonneg_failing_value(kind, fails, arr, i):
    v = arr[i]
    candidates = []
    for magnitude in range(abs(v)):
        candidates += [0] if magnitude == 0 else [magnitude, -magnitude]
    if v < 0:
        candidates.append(-v)  # same magnitude, flip to non-negative, as a last resort

    for candidate_val in candidates:
        candidate = list(arr)
        candidate[i] = candidate_val
        if kind == "search" and candidate != sorted(candidate):
            continue
        if fails(candidate):
            return candidate_val
    return None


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
            if arr[i] == 0:
                continue
            best = _closest_nonneg_failing_value(kind, fails, arr, i)
            if best is not None:
                arr[i] = best
                changed = True
                break

    return (arr,) + rest


def _input_repr(kind, args):
    if kind == "sort":
        return repr(args[0])
    arr, target = args
    return "%s, target %r" % (repr(arr), target)


def _describe(kind, args, reason, actual, tested):
    where = _input_repr(kind, args)
    if reason == "never finished":
        body = "never finished (infinite loop)"
    elif reason.startswith("crashed"):
        body = reason
    elif kind == "sort":
        expected = sorted(args[0])
        body = "returned %s instead of %s" % (repr(actual), repr(expected))
    else:
        arr, target = args
        matches = [i for i, v in enumerate(arr) if v == target]
        expected_desc = "an index for %r" % (target,) if matches else "not found (-1, None, or False)"
        body = "returned %r instead of %s" % (actual, expected_desc)
    return "Breaks on %s: %s (tested %d input%s)" % (where, body, tested, "" if tested == 1 else "s")


KEEP_TYPES = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Import, ast.ImportFrom)


def replay_source(code, name, args):
    tree = ast.parse(code)
    lines = code.splitlines()
    out = [""] * len(lines)
    for node in tree.body:
        if isinstance(node, KEEP_TYPES):
            start = node.lineno - 1
            end = getattr(node, "end_lineno", node.lineno)
            for i in range(start, end):
                out[i] = lines[i]
    call = "%s(%s)" % (name, ", ".join(repr(a) for a in args))
    return "\n".join(out) + "\n\n" + call + "\n"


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
    shrunk_status, shrunk_reason, actual = _run(target["kind"], func, shrunk)
    if shrunk_status == "fail":
        reason = shrunk_reason
    return {
        "status": "fail",
        "name": target["name"],
        "kind": target["kind"],
        "original": original,
        "shrunk": shrunk,
        "reason": reason,
        "actual": actual,
        "tested": tested,
        "message": _describe(target["kind"], shrunk, reason, actual, tested),
        "replay": replay_source(code, target["name"], shrunk),
    }


def hunt_json(code, force_kind=None):
    return json.dumps(hunt(code, force_kind=force_kind))
