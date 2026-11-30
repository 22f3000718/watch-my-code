arr = [5, 2, 9, 1, 7, 3]
n = len(arr)
for j in range(n):
    if arr[j] > arr[j + 1]:
        arr[j], arr[j + 1] = arr[j + 1], arr[j]
