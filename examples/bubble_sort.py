# Sort the list from smallest to largest.
def bubble_sort(arr):
    n = len(arr)
    for i in range(n):
        for j in range(n - 1 - i):
            if arr[j] > arr[j + 1]:
                arr[j] = arr[j + 1]
                arr[j + 1] = arr[j]
    return arr


nums = [5, 2, 9, 1, 7, 3]
print(bubble_sort(nums))
