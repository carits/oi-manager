export const CPP_GENERATOR_HELPERS = String.raw`#include "oj_generator.hpp"
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <functional>
#include <iostream>
#include <numeric>
#include <queue>
#include <random>
#include <stdexcept>
#include <string>
#include <unordered_set>
#include <utility>
#include <vector>

using Edge = std::pair<int, int>;
using EdgeId = std::uint64_t;

class Generator {
public:
    explicit Generator(std::uint64_t seed) : rng(seed) {}

    long long randint(long long low, long long high) {
        if (low > high) throw std::invalid_argument("数值下界不能大于上界");
        return std::uniform_int_distribution<long long>(low, high)(rng);
    }

    template<typename T>
    void shuffle(std::vector<T> &values) {
        std::shuffle(values.begin(), values.end(), rng);
    }

    std::vector<EdgeId> sample_unique(EdgeId size, EdgeId count) {
        // Floyd 抽样。只记录选中的编号，不展开整个值域。
        if (count > size) throw std::invalid_argument("抽样数量超过候选容量");
        std::unordered_set<EdgeId> picked;
        std::vector<EdgeId> values;
        picked.reserve(count);
        values.reserve(count);
        for (EdgeId end = size - count; end < size; ++end) {
            auto value = std::uniform_int_distribution<EdgeId>(0, end)(rng);
            if (picked.count(value)) value = end;
            picked.insert(value);
            values.push_back(value);
        }
        return values;
    }

    template<typename Sequence>
    auto choice(const Sequence &values) {
        if (values.empty()) throw std::invalid_argument("候选列表不能为空");
        return values[randint(0, static_cast<long long>(values.size()) - 1)];
    }

    std::vector<long long> array(int n, long long low, long long high, const std::string &shape) {
        if (n < 1 || low > high) throw std::invalid_argument("数组长度和数值范围无效");
        std::vector<long long> values(n);
        if (shape == "permutation" || shape == "reverse_permutation") {
            std::iota(values.begin(), values.end(), 1LL);
            if (shape == "permutation") shuffle(values);
            else std::reverse(values.begin(), values.end());
        } else if (shape == "constant") {
            std::fill(values.begin(), values.end(), randint(low, high));
        } else if (shape == "few_values") {
            const auto width = static_cast<EdgeId>(high) - static_cast<EdgeId>(low);
            if (width >= static_cast<EdgeId>(INT64_MAX)) throw std::invalid_argument("值域过大");
            std::vector<long long> pool;
            for (auto offset : sample_unique(width + 1, std::min<EdgeId>(3, width + 1))) {
                pool.push_back(low + static_cast<long long>(offset));
            }
            for (auto &value : values) value = choice(pool);
        } else if (shape == "alternating") {
            for (int i = 0; i < n; ++i) values[i] = i % 2 ? high : low;
        } else {
            if (shape != "random" && shape != "ascending" && shape != "descending") {
                throw std::invalid_argument("未知数组形式");
            }
            for (auto &value : values) value = randint(low, high);
            if (shape == "ascending") std::sort(values.begin(), values.end());
            if (shape == "descending") std::sort(values.begin(), values.end(), std::greater<long long>());
        }
        return values;
    }

    std::string string(int n, const std::string &alphabet, const std::string &shape, int period) {
        const auto visible = [](unsigned char ch) { return ch >= 33 && ch <= 126; };
        if (n < 1 || alphabet.empty() || !std::all_of(alphabet.begin(), alphabet.end(), visible)) {
            throw std::invalid_argument("字符集必须由非空的可见 ASCII 字符组成，长度必须为正");
        }
        std::string result(n, '?');
        if (shape == "random") {
            for (auto &ch : result) ch = choice(alphabet);
        } else if (shape == "alternating") {
            const auto width = std::min<std::size_t>(2, alphabet.size());
            for (int i = 0; i < n; ++i) result[i] = alphabet[i % width];
        } else if (shape == "periodic") {
            if (period < 1 || period > n) throw std::invalid_argument("周期长度必须在 1 到字符串长度之间");
            for (int i = 0; i < period; ++i) result[i] = choice(alphabet);
            for (int i = period; i < n; ++i) result[i] = result[i % period];
        } else if (shape == "palindrome") {
            for (int i = 0; i < (n + 1) / 2; ++i) result[i] = result[n - 1 - i] = choice(alphabet);
        } else {
            throw std::invalid_argument("未知字符串形式");
        }
        return result;
    }

    std::vector<Edge> tree(int n, const std::string &shape, bool relabel = false) {
        if (n < 1) throw std::invalid_argument("树的点数必须大于零");
        std::vector<Edge> edges;
        if (shape == "random") {
            edges = prufer_tree(n);
        } else {
            if (shape != "chain" && shape != "star" && shape != "binary") {
                throw std::invalid_argument("未知树形");
            }
            edges.reserve(n - 1);
            for (int v = 2; v <= n; ++v) {
                int parent = 1;
                if (shape == "chain") parent = v - 1;
                if (shape == "binary") parent = v / 2;
                edges.emplace_back(parent, v);
            }
        }
        if (relabel) {
            std::vector<int> labels(n);
            std::iota(labels.begin(), labels.end(), 1);
            shuffle(labels);
            for (auto &[u, v] : edges) {
                u = labels[u - 1];
                v = labels[v - 1];
            }
        }
        return edges;
    }

    std::vector<Edge> graph(int n, int m, const std::string &shape, int left) {
        if (n < 1 || m < 0 ||
            (shape != "simple" && shape != "connected" && shape != "dag" && shape != "bipartite")) {
            throw std::invalid_argument("点数、边数或图的类型无效");
        }
        const bool bipartite = shape == "bipartite";
        if (bipartite && (left < 1 || left >= n)) {
            throw std::invalid_argument("二分图两侧都必须至少有一个点");
        }
        const EdgeId capacity = bipartite ? EdgeId(left) * (n - left) : EdgeId(n) * (n - 1) / 2;
        const int minimum = shape == "connected" ? n - 1 : 0;
        if (m < minimum || EdgeId(m) > capacity) {
            throw std::invalid_argument("当前图的边数必须在 " + std::to_string(minimum) + " 到 " +
                                        std::to_string(capacity) + " 之间");
        }
        std::vector<Edge> edges = shape == "connected" ? tree(n, "random") : std::vector<Edge>{};
        std::vector<EdgeId> reserved;
        reserved.reserve(edges.size());
        for (const auto &[u, v] : edges) {
            reserved.push_back(edge_prefix(n, std::min(u, v) - 1) + std::abs(v - u) - 1);
        }
        std::sort(reserved.begin(), reserved.end());
        const EdgeId available = capacity - reserved.size();
        const EdgeId count = m - edges.size();
        edges.reserve(m);
        const auto append = [&](EdgeId index) {
            if (bipartite) {
                edges.emplace_back(index / (n - left) + 1, left + index % (n - left) + 1);
            } else {
                const auto [u, v] = edge_at(n, index);
                edges.emplace_back(u + 1, v + 1);
            }
        };
        if (count <= available / 2) {
            for (auto rank : sample_unique(available, count)) append(available_edge_id(rank, reserved));
        } else {
            // 近满图只抽缺少的边，按编号枚举输出。
            const auto omissions = sample_unique(available, available - count);
            const std::unordered_set<EdgeId> omitted(omissions.begin(), omissions.end());
            auto used = reserved.begin();
            EdgeId rank = 0;
            for (EdgeId index = 0; index < capacity; ++index) {
                if (used != reserved.end() && *used == index) {
                    ++used;
                    continue;
                }
                if (!omitted.count(rank)) append(index);
                ++rank;
            }
        }
        if (shape == "dag") {
            std::vector<int> order(n);
            std::iota(order.begin(), order.end(), 1);
            shuffle(order);
            for (auto &[u, v] : edges) {
                u = order[u - 1];
                v = order[v - 1];
            }
        }
        return edges;
    }

    std::vector<std::vector<long long>> grid(int rows, int cols, long long low, long long high,
                                             const std::string &shape) {
        if (rows < 1 || cols < 1 || 1LL * rows * cols > 80000 || low > high) {
            throw std::invalid_argument("网格面积须在 1 到 80000 之间，且数值下界不能大于上界");
        }
        if (shape != "random" && shape != "constant" && shape != "checkerboard") {
            throw std::invalid_argument("未知网格形式");
        }
        std::vector<std::vector<long long>> cells(rows, std::vector<long long>(cols));
        for (int r = 0; r < rows; ++r) {
            for (int c = 0; c < cols; ++c) {
                cells[r][c] = shape == "random" ? randint(low, high)
                    : (shape == "checkerboard" && (r + c) % 2 ? high : low);
            }
        }
        return cells;
    }

    std::vector<Edge> intervals(int n, int count, const std::string &shape) {
        if (n < 1 || count < 1 ||
            (shape != "random" && shape != "point" && shape != "full" && shape != "nested")) {
            throw std::invalid_argument("区间值域、数量或形式无效");
        }
        std::vector<Edge> ranges;
        ranges.reserve(count);
        for (int i = 0; i < count; ++i) {
            if (shape == "point") {
                const int point = randint(1, n);
                ranges.emplace_back(point, point);
            } else if (shape == "full") {
                ranges.emplace_back(1, n);
            } else if (shape == "nested") {
                const int inset = std::min(i, (n - 1) / 2);
                ranges.emplace_back(1 + inset, n - inset);
            } else {
                const int a = randint(1, n);
                const int b = randint(1, n);
                ranges.emplace_back(std::min(a, b), std::max(a, b));
            }
        }
        return ranges;
    }

private:
    std::mt19937_64 rng;

    std::vector<Edge> prufer_tree(int n) {
        if (n == 1) return {};
        std::vector<int> code(n - 2), degree(n + 1, 1);
        for (int &v : code) {
            v = randint(1, n);
            ++degree[v];
        }
        std::priority_queue<int, std::vector<int>, std::greater<int>> leaves;
        for (int v = 1; v <= n; ++v) if (degree[v] == 1) leaves.push(v);
        std::vector<Edge> edges;
        edges.reserve(n - 1);
        for (int v : code) {
            edges.emplace_back(leaves.top(), v);
            leaves.pop();
            if (--degree[v] == 1) leaves.push(v);
        }
        const int first = leaves.top();
        leaves.pop();
        edges.emplace_back(first, leaves.top());
        return edges;
    }

    static EdgeId edge_prefix(int n, int u) {
        return EdgeId(u) * (2ULL * n - u - 1) / 2;
    }

    static Edge edge_at(int n, EdgeId index) {
        int low = 0, high = n - 1;
        while (high - low > 1) {
            const int middle = low + (high - low) / 2;
            if (edge_prefix(n, middle) <= index) low = middle;
            else high = middle;
        }
        return {low, low + 1 + static_cast<int>(index - edge_prefix(n, low))};
    }

    static EdgeId available_edge_id(EdgeId rank, const std::vector<EdgeId> &reserved) {
        // 在排序的已占用编号中找到需要跳过的前缀。
        std::size_t low = 0, high = reserved.size();
        while (low < high) {
            const auto middle = low + (high - low) / 2;
            if (reserved[middle] - middle <= rank) low = middle + 1;
            else high = middle;
        }
        return rank + low;
    }
};

void print_line(const std::vector<long long> &values) {
    for (std::size_t i = 0; i < values.size(); ++i) {
        if (i) std::cout << ' ';
        std::cout << values[i];
    }
    std::cout << '\n';
}

void print_edges(Generator &gen, std::vector<Edge> &edges, bool weighted,
                 long long weight_min, long long weight_max, bool shuffle_edges) {
    if (weighted && weight_min > weight_max) throw std::invalid_argument("边权下界不能大于上界");
    if (shuffle_edges) gen.shuffle(edges);
    for (const auto &[u, v] : edges) {
        std::cout << u << ' ' << v;
        if (weighted) std::cout << ' ' << gen.randint(weight_min, weight_max);
        std::cout << '\n';
    }
}
`
