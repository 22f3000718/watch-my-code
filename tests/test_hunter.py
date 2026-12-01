import itertools
import sys
from pathlib import Path

import pytest

root = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(root / "src" / "runner"))
import hunter


def dedup_sort(arr):
    return sorted(set(arr))


def crash_empty_sort(arr):
    first = arr[0]
    return sorted(arr)


def good_sort(arr):
    return sorted(arr)


def single_miss_search(arr, target):
    lo, hi = 0, len(arr) - 1
    while lo < hi:
        mid = (lo + hi) // 2
        if arr[mid] == target:
            return mid
        elif arr[mid] < target:
            lo = mid + 1
        else:
            hi = mid - 1
    return -1


def infinite_loop_search(arr, target):
    lo, hi = 0, len(arr) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        if arr[mid] == target:
            return mid
        elif arr[mid] < target:
            lo = mid
        else:
            hi = mid - 1
    return -1


def good_search(arr, target):
    lo, hi = 0, len(arr) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        if arr[mid] == target:
            return mid
        elif arr[mid] < target:
            lo = mid + 1
        else:
            hi = mid - 1
    return -1


BAD_SORT_DEDUP_CODE = """
def bubble_sort(arr):
    return sorted(set(arr))

nums = [5, 2, 9, 1, 7, 3]
print(bubble_sort(nums))
"""

BAD_SORT_CRASH_EMPTY_CODE = """
def bubble_sort(arr):
    first = arr[0]
    return sorted(arr)

nums = [5, 2, 9, 1, 7, 3]
print(bubble_sort(nums))
"""

BAD_SEARCH_SINGLE_CODE = """
def binary_search(arr, target):
    lo, hi = 0, len(arr) - 1
    while lo < hi:
        mid = (lo + hi) // 2
        if arr[mid] == target:
            return mid
        elif arr[mid] < target:
            lo = mid + 1
        else:
            hi = mid - 1
    return -1

nums = [1, 3, 4, 7, 9, 11, 15]
print(binary_search(nums, 7))
"""

BAD_SEARCH_LOOP_CODE = """
def binary_search(arr, target):
    lo, hi = 0, len(arr) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        if arr[mid] == target:
            return mid
        elif arr[mid] < target:
            lo = mid
        else:
            hi = mid - 1
    return -1

nums = [1, 3, 4, 7, 9, 11, 15]
print(binary_search(nums, 7))
"""

GOOD_SORT_CODE = """
def bubble_sort(arr):
    return sorted(arr)

nums = [5, 2, 9, 1, 7, 3]
print(bubble_sort(nums))
"""

GOOD_SEARCH_CODE = """
def binary_search(arr, target):
    lo, hi = 0, len(arr) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        if arr[mid] == target:
            return mid
        elif arr[mid] < target:
            lo = mid + 1
        else:
            hi = mid - 1
    return -1

nums = [1, 3, 4, 7, 9, 11, 15]
print(binary_search(nums, 9))
"""


def test_detect_target_sort():
    assert hunter.detect_target(GOOD_SORT_CODE) == {"name": "bubble_sort", "kind": "sort"}


def test_detect_target_search():
    assert hunter.detect_target(GOOD_SEARCH_CODE) == {"name": "binary_search", "kind": "search"}


def test_detect_target_none_without_call():
    assert hunter.detect_target("def f(a):\n    return a\n") is None


def test_detect_target_none_without_functions():
    assert hunter.detect_target("x = 1\nprint(x)\n") is None


def test_detect_target_none_on_syntax_error():
    assert hunter.detect_target("def f(:\n") is None


def test_detect_target_none_for_ambiguous_arity():
    code = "def f(a, b, c):\n    return a\nf(1, 2, 3)\n"
    assert hunter.detect_target(code) is None


def test_generate_inputs_fixed_cases_come_first():
    first_sort = next(hunter.generate_inputs("sort", 0))
    assert first_sort == ([],)
    first_search = next(hunter.generate_inputs("search", 0))
    assert first_search == ([], 0)


def test_generate_inputs_deterministic_for_same_seed():
    a = list(itertools.islice(hunter.generate_inputs("sort", 42), 30))
    b = list(itertools.islice(hunter.generate_inputs("sort", 42), 30))
    assert a == b


def test_generate_inputs_random_tail_respects_ranges():
    tail = itertools.islice(hunter.generate_inputs("sort", 1), len(hunter._fixed_sort_cases()), len(hunter._fixed_sort_cases()) + 50)
    for (values,) in tail:
        assert 0 <= len(values) <= 8
        assert all(-5 <= v <= 5 for v in values)


def test_check_pass_good_sort():
    assert hunter.check("sort", good_sort, ([3, 1, 2],)) == ("pass", None)


def test_check_fail_dedup_sort():
    assert hunter.check("sort", dedup_sort, ([2, 2],)) == ("fail", "wrong result")


def test_check_fail_crash_empty_sort():
    assert hunter.check("sort", crash_empty_sort, ([],)) == ("fail", "crashed: IndexError")


def test_check_pass_good_search():
    assert hunter.check("search", good_search, ([1, 3, 4, 7, 9], 7)) == ("pass", None)


def test_check_fail_single_miss_search():
    assert hunter.check("search", single_miss_search, ([3], 3)) == ("fail", "wrong result")


def test_check_fail_infinite_loop_search():
    assert hunter.check("search", infinite_loop_search, ([3], 999)) == ("fail", "never finished")


def test_hunt_finds_dedup_bug():
    result = hunter.hunt(BAD_SORT_DEDUP_CODE)
    assert result["status"] == "fail"
    assert result["name"] == "bubble_sort"
    assert result["kind"] == "sort"
    assert result["reason"] == "wrong result"


def test_hunt_finds_crash_on_empty():
    result = hunter.hunt(BAD_SORT_CRASH_EMPTY_CODE)
    assert result["status"] == "fail"
    assert result["reason"] == "crashed: IndexError"


def test_hunt_finds_single_item_search_bug():
    result = hunter.hunt(BAD_SEARCH_SINGLE_CODE)
    assert result["status"] == "fail"
    assert result["kind"] == "search"
    assert result["reason"] == "wrong result"


def test_hunt_finds_infinite_loop_search_bug():
    result = hunter.hunt(BAD_SEARCH_LOOP_CODE)
    assert result["status"] == "fail"
    assert result["kind"] == "search"
    assert result["reason"] == "never finished"


def test_hunt_passes_good_sort():
    result = hunter.hunt(GOOD_SORT_CODE)
    assert result["status"] == "pass"
    assert result["tested"] > 0


def test_hunt_passes_good_search():
    result = hunter.hunt(GOOD_SEARCH_CODE)
    assert result["status"] == "pass"
    assert result["tested"] > 0


def test_hunt_status_unsure_without_target():
    result = hunter.hunt("def f(a, b, c):\n    return a\nf(1, 2, 3)\n")
    assert result["status"] == "unsure"


def test_hunt_prefers_smaller_failure_over_first_encountered():
    code = """
def weird_sort(arr):
    if 4 in arr:
        return sorted(arr) + [0]
    return sorted(arr)

nums = [1, 2, 3]
print(weird_sort(nums))
"""
    result = hunter.hunt(code)
    assert result["status"] == "fail"
    assert result["reason"] == "wrong result"
    # the first fixed case containing a 4 is size 5 ([1, 2, 3, 4, 5]); a
    # smaller failing case should be found later in the scan and preferred
    assert len(result["original"][0]) < 5


def test_hunt_returns_original_and_shrunk():
    result = hunter.hunt(BAD_SORT_DEDUP_CODE)
    assert "original" in result and "shrunk" in result
    assert len(result["shrunk"][0]) <= len(result["original"][0])


def test_hunt_shrinks_dedup_bug_to_two_item_duplicate():
    result = hunter.hunt(BAD_SORT_DEDUP_CODE)
    shrunk_list = result["shrunk"][0]
    assert len(shrunk_list) == 2
    assert shrunk_list[0] == shrunk_list[1]


def test_hunt_message_matches_breaks_on_format():
    result = hunter.hunt(BAD_SORT_DEDUP_CODE)
    assert result["message"] == "Breaks on [2, 2]: returned [2] instead of [2, 2] (tested 300 inputs)"


def test_hunt_fail_message_shows_tested_count():
    result = hunter.hunt(BAD_SORT_DEDUP_CODE)
    assert "tested %d input" % result["tested"] in result["message"]


def test_hunt_pass_message_shows_tested_count_via_tested_field():
    result = hunter.hunt(GOOD_SORT_CODE)
    assert result["tested"] > 0


def test_hunt_fail_result_includes_actual_value():
    result = hunter.hunt(BAD_SORT_DEDUP_CODE)
    assert result["actual"] == [2]


def test_hunt_replay_defines_function_and_calls_it_with_shrunk_args():
    result = hunter.hunt(BAD_SORT_DEDUP_CODE)
    ns = {}
    exec(compile(result["replay"], "<replay>", "exec"), ns)
    assert "bubble_sort" in ns
    assert "nums" not in ns  # the original script's own top-level code is not replayed


def test_replay_source_preserves_original_line_numbers():
    result = hunter.hunt(BAD_SORT_DEDUP_CODE)
    replay_lines = result["replay"].splitlines()
    original_lines = BAD_SORT_DEDUP_CODE.splitlines()
    # the function def is on line 2 of BAD_SORT_DEDUP_CODE (line 1 is blank)
    def_line = next(i for i, l in enumerate(original_lines) if l.startswith("def bubble_sort"))
    assert replay_lines[def_line].startswith("def bubble_sort")


def test_shrink_keeps_negative_only_down_to_the_smallest_magnitude_that_still_fails():
    def flags_negative(arr):
        if any(v < 0 for v in arr):
            return sorted(arr) + [0]
        return sorted(arr)

    # the bug genuinely needs a negative value, so shrink should still keep
    # the sign, but only at the smallest magnitude that still triggers it
    shrunk = hunter.shrink("sort", flags_negative, ([-3],))
    assert shrunk == ([-1],)


def test_shrink_crosses_zero_to_reach_nonnegative_when_still_failing():
    def flags_specific_magnitude(arr):
        # fails whenever arr contains a value with abs() == 4, regardless of sign
        if any(abs(v) == 4 for v in arr):
            return sorted(arr) + [0]
        return sorted(arr)

    shrunk = hunter.shrink("sort", flags_specific_magnitude, ([-4, 1],))
    # -4 should shrink toward the non-negative 4 rather than staying negative or going to -1..-3
    assert shrunk[0][0] == 4


def test_hunt_force_kind_overrides_arity_guess():
    code = """
def weird(a, b, c):
    return sorted(a)

weird([1], [2], [3])
"""
    auto = hunter.detect_target(code)
    assert auto is None
    forced = hunter.detect_target(code, force_kind="sort")
    assert forced == {"name": "weird", "kind": "sort"}


def test_hunt_accepts_force_kind():
    result = hunter.hunt(BAD_SEARCH_SINGLE_CODE, force_kind="search")
    assert result["status"] == "fail"
    assert result["kind"] == "search"


def test_shrink_removes_items_while_still_failing():
    shrunk = hunter.shrink("sort", dedup_sort, ([5, 5, 1, 2, 3],))
    assert len(shrunk[0]) == 2
    assert shrunk[0][0] == shrunk[0][1]
    assert hunter.check("sort", dedup_sort, shrunk) == ("fail", "wrong result")


def test_shrink_keeps_target_fixed_and_list_sorted_for_search():
    shrunk = hunter.shrink("search", infinite_loop_search, ([1, 3, 4, 7, 9, 11, 15], hunter.ABSENT))
    arr, target = shrunk
    assert target == hunter.ABSENT
    assert arr == sorted(arr)
    assert hunter.check("search", infinite_loop_search, shrunk)[0] == "fail"


def test_shrink_on_passing_input_returns_unchanged():
    args = ([3, 1, 2],)
    assert hunter.shrink("sort", good_sort, args) == args
