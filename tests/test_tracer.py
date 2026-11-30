import json
import sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(root / "src" / "runner"))
import tracer


def trace(path):
    return json.loads(tracer.run((root / path).read_text()))


def check(cond, msg):
    print(("ok   " if cond else "FAIL ") + msg)
    if not cond:
        check.failed = True


check.failed = False

r = trace("examples/bubble_sort.py")
steps = r["steps"]
check(r["error"] is None, "bubble sort runs without error")
check(0 < len(steps) < 5000, f"bubble sort has {len(steps)} steps")
first = next(s for s in steps if "arr" in s["vars"])
ref = first["vars"]["arr"]["ref"]
check(first["objects"][ref]["items"] == [5, 2, 9, 1, 7, 3], "initial list captured")
mod = steps[-1]["stack"][0]["vars"]
check(mod["nums"]["ref"] == ref, "nums and arr share one id")
final = steps[-1]["objects"][ref]["items"]
check(sorted(final) != sorted([5, 2, 9, 1, 7, 3]), f"bug visible: values lost, final {final}")
check(r["output"].strip() == str(final), "stdout captured")
check(any(s["event"] == "call" for s in steps), "call event recorded")
check(any(s["event"] == "return" for s in steps), "return event recorded")

r = trace("examples/binary_search.py")
check(r["error"] and r["error"]["type"] == "StepLimit", "binary search hits step limit")
check(len(r["steps"]) == 5000, "stopped at exactly 5000 steps")

r = trace("examples/bfs.py")
check(r["error"]["type"] == "AssertionError", "bfs assert fails")
check(r["error"]["line"] == 30, f"error line {r['error']['line']}")
check(r["steps"][-1]["event"] == "exception", "last step is the exception")
check("deque" in json.dumps(r["steps"]), "deque class kept")

r = json.loads(tracer.run("x = [1, 2]\nprint(x[5])\n"))
check(r["error"]["type"] == "IndexError" and r["error"]["line"] == 2, "IndexError line")
r = json.loads(tracer.run("def f(:\n  pass\n"))
check(r["error"]["type"] == "SyntaxError" and r["error"]["line"] == 1, "SyntaxError line")
r = json.loads(tracer.run("name = input('Name? ')\nprint('hi', name)\n", "Ada"))
check(r["output"] == "Name? Ada\nhi Ada\n", "input() reads from stdin box")
r = json.loads(tracer.run("class N:\n    def __init__(self, v):\n        self.v = v\n        self.next = None\na = N(1)\na.next = N(2)\na.next.next = a\n"))
objs = r["steps"][-1]["objects"]
check(len(objs) == 2, "cyclic objects encoded once each")

sys.exit(1 if check.failed else 0)
