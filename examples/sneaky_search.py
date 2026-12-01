# Return the index of target in a sorted list, or -1.
def sneaky_search(arr, target):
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
print(sneaky_search(nums, 7))
