export const PYTHON_GENERATOR_HELPERS = String.raw`import heapq
import json
import random
import sys


class Generator:
    """所有随机操作都从测试点的 seed 派生。"""

    def __init__(self, seed):
        self.rng = random.Random(seed)

    def randint(self, low, high):
        if low > high:
            raise ValueError("数值下界不能大于上界")
        return self.rng.randint(low, high)

    def choice(self, values):
        if not values:
            raise ValueError("候选列表不能为空")
        return self.rng.choice(values)

    def shuffle(self, values):
        self.rng.shuffle(values)

    def sample_unique(self, size, count):
        # Floyd 抽样。只记录选中的编号，不展开整个值域。
        if not 0 <= count <= size:
            raise ValueError(f"抽样数量必须在 0 到 {size} 之间")
        picked = set()
        values = []
        for end in range(size - count, size):
            value = self.randint(0, end)
            value = end if value in picked else value
            picked.add(value)
            values.append(value)
        return values

    def array(self, n, low, high, shape):
        if n < 1 or low > high:
            raise ValueError("数组长度和数值范围无效")
        if shape == "permutation" or shape == "reverse_permutation":
            values = list(range(1, n + 1))
            if shape == "permutation":
                self.shuffle(values)
            else:
                values.reverse()
            return values
        if shape == "constant":
            return [self.randint(low, high)] * n
        if shape == "few_values":
            pool = [low + offset for offset in self.sample_unique(high - low + 1, min(3, high - low + 1))]
            return [self.choice(pool) for _ in range(n)]
        if shape == "alternating":
            return [high if i % 2 else low for i in range(n)]
        if shape not in ("random", "ascending", "descending"):
            raise ValueError("未知数组形式")
        values = [self.randint(low, high) for _ in range(n)]
        if shape != "random":
            values.sort(reverse=(shape == "descending"))
        return values

    def string(self, n, alphabet, shape, period):
        if n < 1 or not alphabet or any(not 33 <= ord(c) <= 126 for c in alphabet):
            raise ValueError("字符集必须由非空的可见 ASCII 字符组成，长度必须为正")
        if shape == "random":
            return "".join(self.choice(alphabet) for _ in range(n))
        if shape == "alternating":
            return "".join(alphabet[i % min(2, len(alphabet))] for i in range(n))
        if shape == "periodic":
            if not 1 <= period <= n:
                raise ValueError("周期长度必须在 1 到字符串长度之间")
            unit = "".join(self.choice(alphabet) for _ in range(period))
            return (unit * ((n + period - 1) // period))[:n]
        if shape == "palindrome":
            half = "".join(self.choice(alphabet) for _ in range((n + 1) // 2))
            return half + half[:n // 2][::-1]
        raise ValueError("未知字符串形式")

    def tree(self, n, shape, relabel=False):
        if n < 1:
            raise ValueError("树的点数必须大于零")
        if shape == "chain":
            edges = [(v - 1, v) for v in range(2, n + 1)]
        elif shape == "star":
            edges = [(1, v) for v in range(2, n + 1)]
        elif shape == "binary":
            edges = [(v // 2, v) for v in range(2, n + 1)]
        elif shape == "random":
            edges = self._prufer_tree(n)
        else:
            raise ValueError("未知树形")
        if relabel:
            labels = list(range(1, n + 1))
            self.shuffle(labels)
            edges = [(labels[u - 1], labels[v - 1]) for u, v in edges]
        return edges

    def _prufer_tree(self, n):
        if n == 1:
            return []
        code = [self.randint(1, n) for _ in range(n - 2)]
        degree = [1] * (n + 1)
        for v in code:
            degree[v] += 1
        leaves = [v for v in range(1, n + 1) if degree[v] == 1]
        heapq.heapify(leaves)
        edges = []
        for v in code:
            edges.append((heapq.heappop(leaves), v))
            degree[v] -= 1
            if degree[v] == 1:
                heapq.heappush(leaves, v)
        edges.append((heapq.heappop(leaves), heapq.heappop(leaves)))
        return edges

    def graph(self, n, m, shape, left):
        if n < 1 or shape not in ("simple", "connected", "dag", "bipartite"):
            raise ValueError("点数或图的类型无效")
        if shape == "bipartite" and not 1 <= left < n:
            raise ValueError("二分图两侧都必须至少有一个点")
        capacity = left * (n - left) if shape == "bipartite" else n * (n - 1) // 2
        minimum = n - 1 if shape == "connected" else 0
        if not minimum <= m <= capacity:
            raise ValueError(f"当前图的边数必须在 {minimum} 到 {capacity} 之间")
        fixed = self.tree(n, "random") if shape == "connected" else []
        reserved = sorted(_edge_id(n, min(u, v) - 1, max(u, v) - 1) for u, v in fixed)
        pairs = list(fixed)
        for index in self._edge_ids(capacity, m - len(fixed), reserved):
            if shape == "bipartite":
                u, v = divmod(index, n - left)
                pairs.append((u + 1, left + v + 1))
            else:
                u, v = _edge_at(n, index)
                pairs.append((u + 1, v + 1))
        if shape == "dag":
            order = list(range(1, n + 1))
            self.shuffle(order)
            pairs = [(order[u - 1], order[v - 1]) for u, v in pairs]
        return pairs

    def _edge_ids(self, capacity, count, reserved):
        available = capacity - len(reserved)
        if count <= available // 2:
            for rank in self.sample_unique(available, count):
                yield _available_edge_id(rank, reserved)
            return
        # 近满图只抽缺少的边，按编号枚举输出。
        omitted = set(self.sample_unique(available, available - count))
        reserved_set = set(reserved)
        rank = 0
        for index in range(capacity):
            if index in reserved_set:
                continue
            if rank not in omitted:
                yield index
            rank += 1

    def grid(self, rows, cols, low, high, shape):
        if rows < 1 or cols < 1 or rows * cols > 80000 or low > high:
            raise ValueError("网格面积须在 1 到 80000 之间，且数值下界不能大于上界")
        if shape not in ("random", "constant", "checkerboard"):
            raise ValueError("未知网格形式")
        for row in range(rows):
            if shape == "random":
                yield [self.randint(low, high) for _ in range(cols)]
            elif shape == "constant":
                yield [low] * cols
            else:
                yield [high if (row + col) % 2 else low for col in range(cols)]

    def intervals(self, n, count, shape):
        if n < 1 or count < 1 or shape not in ("random", "point", "full", "nested"):
            raise ValueError("区间值域、数量或形式无效")
        for i in range(count):
            if shape == "point":
                point = self.randint(1, n)
                yield point, point
            elif shape == "full":
                yield 1, n
            elif shape == "nested":
                inset = min(i, (n - 1) // 2)
                yield 1 + inset, n - inset
            else:
                a, b = self.randint(1, n), self.randint(1, n)
                yield min(a, b), max(a, b)


def _edge_prefix(n, u):
    return u * (2 * n - u - 1) // 2


def _edge_id(n, u, v):
    return _edge_prefix(n, u) + v - u - 1


def _edge_at(n, index):
    low, high = 0, n - 1
    while high - low > 1:
        middle = (low + high) // 2
        if _edge_prefix(n, middle) <= index:
            low = middle
        else:
            high = middle
    return low, low + 1 + index - _edge_prefix(n, low)


def _available_edge_id(rank, reserved):
    # 在排序的已占用编号中找到需要跳过的前缀。
    low, high = 0, len(reserved)
    while low < high:
        middle = (low + high) // 2
        if reserved[middle] - middle <= rank:
            low = middle + 1
        else:
            high = middle
    return rank + low


def print_edges(gen, edges, weighted, weight_min, weight_max, shuffle_edges):
    if weighted and weight_min > weight_max:
        raise ValueError("边权下界不能大于上界")
    if shuffle_edges:
        gen.shuffle(edges)
    for u, v in edges:
        if weighted:
            print(u, v, gen.randint(weight_min, weight_max))
        else:
            print(u, v)


def main():
    try:
        ctx = json.load(sys.stdin)
        if ctx["protocol"] != "oj.generator/v1":
            raise ValueError("生成器协议必须是 oj.generator/v1")
        seed = ctx["seed"]
        if not isinstance(seed, str) or not seed.isascii() or not seed.isdecimal() or int(seed) >= 2**64:
            raise ValueError("seed 必须是 64 位无符号十进制字符串")
        params = ctx["params"]
        if not isinstance(params, dict):
            raise ValueError("params 必须是对象")
        generate(Generator(int(seed)), params)
    except (KeyError, TypeError, ValueError) as error:
        print(error, file=sys.stderr)
        return 1
    return 0
`
