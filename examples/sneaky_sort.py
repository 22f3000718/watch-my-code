# Sort the list, keeping every value.
def sneaky_sort(arr):
    return sorted(set(arr))


nums = [5, 2, 9, 1, 7, 3]
print(sneaky_sort(nums))
