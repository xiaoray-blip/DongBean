"""One bounded numerical request. Parsed AST nodes are data, never executable code."""
import ast
import json
import math
import operator
import re
import statistics
import sys


class Limit(Exception):
    pass


def require(ok, reason):
    if not ok:
        raise Limit(reason)


def number(value):
    require(type(value) in (int, float) and abs(value) <= 10**50, "需要绝对值不超过 10^50 的有限实数。")
    return value


def integer(value):
    require(type(value) is int, "此处需要整数。")
    return value


def sequence(value):
    require(type(value) is list, "此处需要数字列表。")
    return value


def dataset(text):
    fields = [s for s in re.split(r"[,，;；\s]+", text) if s]
    require(len(fields) <= 4096, "输入数据最多 4096 个数。")
    result = []
    for token in fields:
        require(len(token) <= 60 and re.fullmatch(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?", token),
                "输入仅接受数字，请去掉表头，用逗号或空格分隔。")
        result.append(number(int(token) if re.fullmatch(r"[+-]?\d+", token) else float(token)))
    return result


unary = {"abs": abs, "sqrt": math.sqrt, "sin": math.sin, "cos": math.cos, "exp": math.exp,
         "log": math.log, "log10": math.log10, "floor": math.floor, "ceil": math.ceil}
reduce_list = {"mean": statistics.fmean, "median": statistics.median, "sum": sum, "min": min,
               "max": max, "len": len, "stdev": statistics.stdev, "variance": statistics.variance}
functions = set(unary) | set(reduce_list) | {"range", "round", "print"}
binary = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv,
          ast.FloorDiv: operator.floordiv, ast.Mod: operator.mod, ast.Pow: operator.pow}
compare = {ast.Lt: operator.lt, ast.LtE: operator.le, ast.Gt: operator.gt, ast.GtE: operator.ge,
           ast.Eq: operator.eq, ast.NotEq: operator.ne}
nodes = {ast.Module, ast.Assign, ast.AugAssign, ast.Expr, ast.For, ast.If, ast.Name, ast.Load, ast.Store,
         ast.Constant, ast.List, ast.Subscript, ast.UnaryOp, ast.UAdd, ast.USub, ast.BinOp,
         ast.Call, ast.Compare} | set(binary) | set(compare)


def validate(tree):
    # Verify the entire tree first, including branches which will not run.
    stack = [(tree, 0)]
    count = 0
    while stack:
        n, depth = stack.pop()
        count += 1
        require(count <= 640 and depth <= 32, "代码结构过长或嵌套过深。")
        require(type(n) in nodes, "不支持这种语法。仅可使用数字、列表和计算语句。")
        if isinstance(n, ast.Name):
            require(re.fullmatch("[A-Za-z][A-Za-z0-9_]{0,31}", n.id), "变量名请用英文字母开头。")
            if isinstance(n.ctx, ast.Store):
                require(n.id not in functions | {"data", "pi", "e"}, "不能改写内置名称。")
        elif isinstance(n, ast.Assign):
            require(len(n.targets) == 1 and type(n.targets[0]) is ast.Name, "只可给单个变量赋值。")
        elif isinstance(n, (ast.For, ast.AugAssign)):
            require(type(n.target) is ast.Name and not getattr(n, "orelse", None), "请使用简单循环或赋值。")
        elif isinstance(n, ast.Constant):
            number(n.value)
        elif isinstance(n, ast.Call):
            require(type(n.func) is ast.Name and n.func.id in functions and not n.keywords,
                    "只能直接调用内置的数学、统计和输出函数。")
        elif isinstance(n, ast.Compare):
            require(len(n.ops) == 1, "请逐项比较两个数。")
        stack.extend((child, depth + 1) for child in ast.iter_child_nodes(n))


class Calculator:
    def __init__(self, data):
        self.values = {"data": data, "pi": math.pi, "e": math.e}
        self.remaining = 80000
        self.output = ""
        self.line = 1
        self.last = None

    def charge(self, n=1):
        self.remaining -= n
        require(self.remaining >= 0, "计算量超过本次限制，请缩小循环或数据量。")

    def arithmetic(self, op, a, b):
        number(a)
        number(b)
        if isinstance(op, ast.Pow):
            require(abs(b) <= 16, "指数绝对值上限为 16。")
        return number(binary[type(op)](a, b))

    def append(self, value):
        if type(value) is list:
            self.charge(len(value))
        text = str(value)
        require(len(self.output) + len(text) < 12000, "输出最多 12000 字，请减少输出项。")
        self.output += text + "\n"

    def call(self, name, args):
        if name == "range":
            require(1 <= len(args) <= 3 and all(abs(integer(v)) <= 10**8 for v in args),
                    "range 使用 1 到 3 个整数参数。")
            values = range(*args)
            require(len(values) <= 4096, "每个 range 最多 4096 项。")
            self.charge(len(values))
            return list(values)
        if name == "round":
            require(len(args) in (1, 2) and (len(args) == 1 or abs(integer(args[1])) <= 12),
                    "round 保留位数范围为 -12 到 12。")
            return number(round(number(args[0]), *args[1:]))
        require(len(args) == 1, "该函数需要一个参数。")
        if name in unary:
            return number(unary[name](number(args[0])))
        if name in reduce_list:
            values = sequence(args[0])
            self.charge(len(values))
            return number(reduce_list[name](values))
        raise Limit("请在单独一行使用 print 输出计算结果。")

    def expr(self, n):
        self.charge()
        if type(n) is ast.Name:
            require(n.id in self.values, "变量尚未赋值。")
            return self.values[n.id]
        if type(n) is ast.Constant:
            return number(n.value)
        if type(n) is ast.List:
            return [number(self.expr(item)) for item in n.elts]
        if type(n) is ast.UnaryOp:
            value = number(self.expr(n.operand))
            return -value if type(n.op) is ast.USub else value
        if type(n) is ast.Subscript:
            return sequence(self.expr(n.value))[integer(self.expr(n.slice))]
        if type(n) is ast.BinOp:
            return self.arithmetic(n.op, self.expr(n.left), self.expr(n.right))
        if type(n) is ast.Compare:
            return int(compare[type(n.ops[0])](number(self.expr(n.left)), number(self.expr(n.comparators[0]))))
        if type(n) is ast.Call:
            return self.call(n.func.id, [self.expr(arg) for arg in n.args])
        raise Limit("不支持的表达式。")

    def block(self, statements):
        for n in statements:
            self.line = n.lineno
            self.charge()
            self.last = None
            if type(n) is ast.Assign:
                self.values[n.targets[0].id] = self.expr(n.value)
            elif type(n) is ast.AugAssign:
                self.values[n.target.id] = self.arithmetic(n.op, self.expr(n.target), self.expr(n.value))
            elif type(n) is ast.Expr:
                if type(n.value) is ast.Call and n.value.func.id == "print":
                    require(len(n.value.args) == 1, "print 每次输出一个结果。")
                    self.append(self.expr(n.value.args[0]))
                else:
                    self.last = self.expr(n.value)
            elif type(n) is ast.If:
                self.block(n.body if number(self.expr(n.test)) else n.orelse)
            elif type(n) is ast.For:
                values = sequence(self.expr(n.iter))
                self.charge(len(values))
                for value in values:
                    self.values[n.target.id] = value
                    self.block(n.body)
            else:
                raise Limit("不支持的语句。")


def calculate(payload):
    require(type(payload) is dict and set(payload) == {"code", "data"}, "请求无效。")
    code = payload["code"]
    require(type(code) is str and 0 < len(code) <= 4096, "代码最多 4096 字。")
    require(type(payload["data"]) is str and len(payload["data"]) <= 24000, "数据过长。")
    tree = ast.parse(code)
    validate(tree)
    calc = Calculator(dataset(payload["data"]))
    try:
        calc.block(tree.body)
        if calc.last is not None:
            calc.append(calc.last)
    except Limit as exc:
        raise Limit(f"第 {calc.line} 行 · {exc}") from None
    except (ArithmeticError, ValueError, IndexError, TypeError):
        raise Limit(f"第 {calc.line} 行 · 请检查数据量、数字范围、索引或除数。") from None
    require(calc.output, "请以计算表达式结尾，或使用 print 输出结果。")
    return calc.output.rstrip()


if __name__ == "__main__":
    try:
        request = sys.stdin.buffer.read(180001)
        require(len(request) <= 180000, "输入过长。")
        reply = {"text": calculate(json.loads(request.decode("utf-8")))}
    except Limit as error:
        reply = {"error": str(error)}
    except SyntaxError as error:
        reply = {"error": f"第 {error.lineno or 1} 行 · 语法不正确。"}
    except Exception:
        reply = {"error": "无法处理此计算，请检查输入。"}
    sys.stdout.buffer.write(json.dumps(reply, ensure_ascii=True).encode("ascii"))
