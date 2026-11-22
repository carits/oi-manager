"""运行: python packages/judge-protocol/scripts/check-generator-toolkit.py [下载的 ZIP]"""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZipFile


FAMILIES = ("arrays", "strings", "trees", "graphs", "grids", "intervals")
LIMIT = 1024 * 1024


def read_sources(archive):
    if archive:
        with ZipFile(archive) as package:
            assert package.testzip() is None
            assert "README-使用说明.txt" in package.namelist()
            files = {}
            for kind in FAMILIES:
                config = json.loads(package.read(f"示例/{kind}/parameters.json"))
                sources = [package.read(f"示例/{kind}/generator.{ext}") for ext in ("cpp", "py")]
                contexts = [json.loads(package.read(f"示例/{kind}/contexts/{item['id']}.json")) for item in config["profiles"]]
                assert json.loads(package.read(f"示例/{kind}/context.json")) == contexts[0]
                files[kind] = (*sources, contexts)
            assert b"generator.cpp" in package.read("README-使用说明.txt")
            assert "上传用/generator.cpp" in package.namelist()
            assert "上传用/generator.py" in package.namelist()
            return package.read("oj_generator.hpp"), files

    registry = Path(__file__).resolve().parents[1] / "dist/index.js"
    data = json.loads(subprocess.check_output([
        "node", "-e",
        "const registry = require(process.argv[1]);"
        "process.stdout.write(JSON.stringify({header:registry.OJ_GENERATOR_CPP_HEADER,"
        "templates:registry.GENERATOR_BUNDLE_IDS.map(registry.getJudgeProgramTemplate)}))",
        str(registry),
    ]))
    pairs = {}
    for kind in FAMILIES:
        cpp = next(item for item in data["templates"] if item["id"] == f"generator-cpp17-{kind}-v1")
        python = next(item for item in data["templates"] if item["id"] == f"generator-python3-{kind}-v1")
        assert cpp["protocolConfig"] == python["protocolConfig"]
        pairs[kind] = (cpp["source"].encode(), python["source"].encode(),
                       [json.loads(item["stdin"]) for item in cpp["examples"]])
    return data["header"].encode(), pairs


def validate_edges(lines, params, tree):
    n = params["n"]
    shape = params["shape"]
    count = n - 1 if tree else params["m"]
    assert lines[0] == (str(n) if tree else f"{n} {count}")
    assert len(lines) == count + 1
    edges = set()
    adjacent = [[] for _ in range(n + 1)]
    degree = [0] * (n + 1)
    dag = not tree and shape == "dag"
    for line in lines[1:]:
        fields = list(map(int, line.split()))
        assert len(fields) == (3 if params["weighted"] else 2)
        u, v = fields[:2]
        assert 1 <= u <= n and 1 <= v <= n and u != v
        key = (min(u, v), max(u, v))
        assert key not in edges
        edges.add(key)
        if params["weighted"]:
            assert params["weightMin"] <= fields[2] <= params["weightMax"]
        if not tree and shape == "bipartite":
            assert u <= params["left"] < v
        adjacent[u].append(v)
        degree[v] += 1
        if not dag:
            adjacent[v].append(u)
            degree[u] += 1
    if tree or shape == "connected":
        reached = {1}
        stack = [1]
        while stack:
            for neighbor in adjacent[stack.pop()]:
                if neighbor not in reached:
                    reached.add(neighbor)
                    stack.append(neighbor)
        assert len(reached) == n
    if tree and shape == "chain":
        assert max(degree) <= 2
    if tree and shape == "star":
        assert max(degree) == n - 1
    if tree and shape == "binary":
        assert max(degree) <= 3
    if dag:
        queue = [i for i in range(1, n + 1) if degree[i] == 0]
        seen = 0
        while queue:
            seen += 1
            for v in adjacent[queue.pop()]:
                degree[v] -= 1
                if degree[v] == 0:
                    queue.append(v)
        assert seen == n


def validate(kind, output, params):
    lines = output.decode().splitlines()
    shape = params["shape"]
    if kind in ("graphs", "trees"):
        validate_edges(lines, params, kind == "trees")
    elif kind == "arrays":
        data = list(map(int, lines[1].split()))
        n = params["n"]
        assert len(lines) == 2 and int(lines[0]) == len(data) == n
        if shape in ("permutation", "reverse_permutation"):
            assert sorted(data) == list(range(1, n + 1))
        else:
            assert all(params["low"] <= v <= params["high"] for v in data)
            if shape == "few_values":
                assert len(set(data)) <= 3
    elif kind == "strings":
        assert len(lines) == 2 and len(lines[1]) == int(lines[0]) == params["n"]
        assert set(lines[1]) <= set(params["alphabet"])
        if shape == "palindrome":
            assert lines[1] == lines[1][::-1]
        if shape == "periodic":
            period = params["period"]
            assert lines[1][period:] == lines[1][:-period]
    elif kind == "grids":
        assert lines[0] == f"{params['rows']} {params['cols']}"
        assert len(lines) == 1 + params["rows"]
        for row, line in enumerate(lines[1:]):
            cells = list(map(int, line.split()))
            assert len(cells) == params["cols"]
            assert all(params["low"] <= val <= params["high"] for val in cells)
            if shape == "checkerboard":
                assert all(val == params["high" if (row + col) % 2 else "low"] for col, val in enumerate(cells))
    else:
        assert lines[0] == f"{params['n']} {params['q']}"
        assert len(lines) == params["q"] + 1
        last = 1, params["n"]
        for line in lines[1:]:
            low, high = map(int, line.split())
            assert 1 <= low <= high <= params["n"]
            if shape == "nested":
                assert last[0] <= low <= high <= last[1]
            last = low, high


def run(command, context):
    return subprocess.run(command, input=json.dumps(context).encode(), capture_output=True, timeout=3)


def main():
    header, families = read_sources(sys.argv[1] if len(sys.argv) > 1 else None)
    with tempfile.TemporaryDirectory(prefix="oi-generator-check-") as temporary:
        root = Path(temporary)
        (root / "oj_generator.hpp").write_bytes(header)
        for kind, (cpp, python, contexts) in families.items():
            cpp_source, python_source, executable = (root / file for file in ("generator.cpp", "generator.py", "generator.exe"))
            cpp_source.write_bytes(cpp)
            python_source.write_bytes(python)
            subprocess.run(["g++", "-std=c++17", "-O2", "-finput-charset=UTF-8", str(cpp_source), "-o", str(executable)], check=True, timeout=60)
            commands = [[str(executable)], [sys.executable, str(python_source)]]
            for command in commands:
                for ctx in contexts:
                    result = run(command, ctx)
                    assert result.returncode == 0, result.stderr.decode(errors="replace")
                    assert 0 < len(result.stdout) <= LIMIT, (kind, ctx["profile"], len(result.stdout))
                    validate(kind, result.stdout, ctx["params"])
                    again = run(command, ctx)
                    assert again.returncode == 0 and again.stdout == result.stdout
                if kind == "graphs":
                    for shape, n, m, left in [("connected", 2, 0, 1), ("simple", 2, 2, 1), ("bipartite", 2, 1, 2)]:
                        invalid = {**contexts[0], "params": {**contexts[0]["params"], "n": n, "m": m, "shape": shape, "left": left}}
                        result = run(command, invalid)
                        assert result.returncode != 0 and result.stderr and not result.stdout
                    for shape, n, m, left in [("connected", 300, 44849, 1), ("connected", 40000, 40000, 1), ("dag", 20, 190, 1), ("bipartite", 20, 100, 10)]:
                        dense = {**contexts[0], "params": {**contexts[0]["params"], "n": n, "m": m, "shape": shape, "left": left}}
                        result = run(command, dense)
                        assert result.returncode == 0 and 0 < len(result.stdout) <= LIMIT, result.stderr
                        validate(kind, result.stdout, dense["params"])
            print(f"{kind}: C++17 + Python 3, {len(contexts)} profiles each")


if __name__ == "__main__":
    main()
