# Visit every node once, closest nodes first.
from collections import deque

graph = {
    "A": ["B", "C"],
    "B": ["A", "D", "E"],
    "C": ["A", "F"],
    "D": ["B"],
    "E": ["B", "F"],
    "F": ["C", "E"],
}


def bfs(start):
    visited = set()
    queue = deque([start])
    order = []
    while queue:
        node = queue.popleft()
        visited.add(node)
        order.append(node)
        for nb in graph[node]:
            if nb not in visited:
                queue.append(nb)
    return order


order = bfs("A")
print(order)
assert len(order) == len(set(order)), "a node was visited twice"
