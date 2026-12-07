"""Trusted Manim templates for the ELMA Animation Studio.

Every template is a fixed function of validated parameters. Nothing here evaluates user or
model supplied source: the renderer only ever passes labels, numbers and colours that the
TypeScript schema has already accepted.
"""

import math
import re

from manim import (
    DOWN,
    LEFT,
    ORIGIN,
    RIGHT,
    UP,
    Arrow,
    Axes,
    BarChart,
    Circle,
    Create,
    Dot,
    FadeIn,
    FadeOut,
    GrowArrow,
    LaggedStart,
    Line,
    MathTex,
    RoundedRectangle,
    Text,
    VGroup,
    Write,
)

# One palette per documentary preset, so templates never invent their own colours.
PALETTES = {
    "minimal-dark": {"bg": "#0e1116", "fg": "#f2f4f8", "accent": "#4da3ff", "muted": "#8b95a5", "second": "#ffb454"},
    "educational-light": {"bg": "#f7f7f4", "fg": "#1c1f24", "accent": "#1f6feb", "muted": "#5b6472", "second": "#c2410c"},
    "cinematic": {"bg": "#12100e", "fg": "#f5efe6", "accent": "#d9a441", "muted": "#9a8f80", "second": "#7fa6a0"},
    "scientific": {"bg": "#0b1220", "fg": "#eaf1ff", "accent": "#38bdf8", "muted": "#7c8aa5", "second": "#a78bfa"},
}


def palette_for(name, background=None):
    palette = dict(PALETTES.get(name, PALETTES["minimal-dark"]))
    if background:
        palette["bg"] = background
    return palette


def title_block(scene, data, palette):
    """Shared heading used by every template."""
    group = VGroup()
    if data.get("title"):
        group.add(Text(data["title"], font_size=44, color=palette["fg"], weight="MEDIUM"))
    if data.get("subtitle"):
        group.add(Text(data["subtitle"], font_size=24, color=palette["muted"]))
    if len(group) == 0:
        return None
    group.arrange(DOWN, buff=0.18).to_edge(UP, buff=0.5)
    scene.add(group)
    return group


def node_box(node, palette, width=2.6, height=1.1):
    """A rounded card with a label and an optional detail line."""
    box = RoundedRectangle(corner_radius=0.12, width=width, height=height,
                           stroke_color=palette["accent"], stroke_width=2,
                           fill_color=palette["accent"], fill_opacity=0.10)
    label = Text(node["label"], font_size=22, color=palette["fg"])
    parts = VGroup(label)
    if node.get("detail"):
        parts.add(Text(node["detail"], font_size=15, color=palette["muted"]))
    parts.arrange(DOWN, buff=0.08).move_to(box.get_center())
    return VGroup(box, parts)


def layout_nodes(nodes, palette, columns=None, width=2.6, height=1.1, buff=0.55):
    """Deterministic grid layout: no physics, no randomness, same input gives the same frame."""
    count = len(nodes)
    columns = columns or (count if count <= 4 else 4)
    rows = (count + columns - 1) // columns
    boxes = VGroup(*[node_box(node, palette, width, height) for node in nodes])
    boxes.arrange_in_grid(rows=rows, cols=columns, buff=buff)
    return boxes


def connect(boxes, edges, palette):
    """Arrows between laid-out boxes, drawn after the boxes appear."""
    arrows = VGroup()
    for edge in edges:
        start, end = boxes[edge["from"]], boxes[edge["to"]]
        arrow = Arrow(start.get_right(), end.get_left(), buff=0.12,
                      color=palette["second"], stroke_width=2.5, max_tip_length_to_length_ratio=0.12)
        arrows.add(arrow)
        if edge.get("label"):
            arrows.add(Text(edge["label"], font_size=14, color=palette["muted"]).next_to(arrow, UP, buff=0.06))
    return arrows


def architecture(scene, data, palette):
    boxes = layout_nodes(data["nodes"], palette).move_to(ORIGIN).shift(DOWN * 0.35)
    scene.add(boxes)
    animations = [LaggedStart(*[FadeIn(box, shift=UP * 0.2) for box in boxes], lag_ratio=0.15)]
    arrows = connect(boxes, data["edges"], palette)
    if len(arrows):
        scene.add(arrows)
        animations.append(LaggedStart(*[GrowArrow(a) for a in arrows if isinstance(a, Arrow)], lag_ratio=0.12))
    return animations


def flowchart(scene, data, palette):
    nodes = data["nodes"]
    boxes = layout_nodes(nodes, palette, columns=1 if len(nodes) <= 4 else 2, width=3.4).move_to(ORIGIN).shift(DOWN * 0.3)
    scene.add(boxes)
    animations = [LaggedStart(*[FadeIn(box, shift=DOWN * 0.2) for box in boxes], lag_ratio=0.2)]
    arrows = connect(boxes, data["edges"], palette)
    if len(arrows):
        scene.add(arrows)
        animations.append(LaggedStart(*[GrowArrow(a) for a in arrows if isinstance(a, Arrow)], lag_ratio=0.15))
    return animations


def neural_network(scene, data, palette):
    nodes = data["nodes"]
    columns = min(4, max(2, len(nodes)))
    boxes = layout_nodes(nodes, palette, columns=columns, width=2.2, height=0.9).move_to(ORIGIN).shift(DOWN * 0.3)
    scene.add(boxes)
    animations = [LaggedStart(*[FadeIn(box, scale=0.85) for box in boxes], lag_ratio=0.12)]
    arrows = connect(boxes, data["edges"], palette)
    if len(arrows):
        scene.add(arrows)
        animations.append(LaggedStart(*[Create(a) for a in arrows if isinstance(a, Arrow)], lag_ratio=0.08))
    return animations


def process(scene, data, palette):
    nodes = data["nodes"]
    boxes = layout_nodes(nodes, palette, columns=min(4, len(nodes)), width=2.5, height=1.0).move_to(ORIGIN).shift(DOWN * 0.3)
    scene.add(boxes)
    animations = [LaggedStart(*[FadeIn(box, shift=RIGHT * 0.15) for box in boxes], lag_ratio=0.18)]
    arrows = connect(boxes, data["edges"], palette)
    if len(arrows):
        scene.add(arrows)
        animations.append(LaggedStart(*[GrowArrow(a) for a in arrows if isinstance(a, Arrow)], lag_ratio=0.12))
    return animations


def statistics(scene, data, palette):
    series = data["series"]
    values = [item["value"] for item in series]
    chart = BarChart(
        values=values,
        bar_names=[item["label"] for item in series],
        y_range=[0, max(values) * 1.2 if max(values) > 0 else 1, max(values) / 4 if max(values) > 0 else 0.25],
        bar_colors=[palette["accent"], palette["second"], palette["muted"], palette["fg"]],
        bar_font_size=18, axis_config={"color": palette["muted"], "font_size": 18},
    )
    chart.move_to(ORIGIN).shift(DOWN * 0.35)
    scene.add(chart)
    return [Create(chart)]


def timeline(scene, data, palette):
    events = data["events"]
    line = Line(LEFT * 5.6, RIGHT * 5.6, color=palette["muted"], stroke_width=3).shift(DOWN * 0.2)
    scene.add(line)
    marks = VGroup()
    step = 11.2 / max(1, len(events) - 1)
    for index, event in enumerate(events):
        x = -5.6 + step * index
        dot = Dot(point=line.get_start() + RIGHT * (5.6 + x), radius=0.09, color=palette["accent"])
        when = Text(event["when"], font_size=18, color=palette["second"]).next_to(dot, DOWN, buff=0.18)
        name = Text(event["label"], font_size=20, color=palette["fg"]).next_to(dot, UP, buff=0.18)
        marks.add(VGroup(dot, when, name))
        if event.get("detail"):
            marks.add(Text(event["detail"], font_size=14, color=palette["muted"]).next_to(name, UP, buff=0.08))
    scene.add(marks)
    return [Create(line), LaggedStart(*[FadeIn(mark, shift=UP * 0.1) for mark in marks], lag_ratio=0.25)]


def comparison(scene, data, palette):
    left = RoundedRectangle(corner_radius=0.12, width=5.0, height=2.6, stroke_color=palette["muted"],
                            stroke_width=2, fill_color=palette["muted"], fill_opacity=0.08)
    right = RoundedRectangle(corner_radius=0.12, width=5.0, height=2.6, stroke_color=palette["accent"],
                             stroke_width=2, fill_color=palette["accent"], fill_opacity=0.10)
    left.shift(LEFT * 3.0 + DOWN * 0.3)
    right.shift(RIGHT * 3.0 + DOWN * 0.3)
    before = VGroup(left, Text(data["before"], font_size=26, color=palette["fg"]).move_to(left.get_center()))
    after = VGroup(right, Text(data["after"], font_size=26, color=palette["fg"]).move_to(right.get_center()))
    scene.add(before, after)
    arrow = Arrow(left.get_right(), right.get_left(), buff=0.15, color=palette["second"], stroke_width=3)
    scene.add(arrow)
    return [FadeIn(before, shift=RIGHT * 0.2), GrowArrow(arrow), FadeIn(after, shift=LEFT * 0.2)]


def math_graph(scene, data, palette):
    low, high = data["domain"]
    axes = Axes(x_range=[low, high, 1], y_range=[-6, 6, 2], x_length=8.4, y_length=4.6,
                axis_config={"color": palette["muted"], "include_numbers": True, "font_size": 16})
    axes.move_to(ORIGIN).shift(DOWN * 0.4)
    # Compile once: the previous version re-parsed the expression for every sampled x.
    plot = compile_expression(data["expression"])
    graph = axes.plot(plot, color=palette["accent"], x_range=[low, high])
    scene.add(axes, graph)
    animations = [Create(axes), Create(graph)]
    if data.get("equation"):
        # The equation is never passed through as LaTeX. It is parsed as restricted arithmetic
        # and re-emitted by our own renderer, so no command, macro or file access can reach TeX.
        equation = MathTex(latex_from_expression(data["equation"]), font_size=40, color=palette["fg"]).to_corner(UP + RIGHT, buff=0.6)
        scene.add(equation)
        animations.append(Write(equation))
    return animations


# Bounds for the arithmetic evaluator. They exist so a hostile or careless expression cannot
# burn CPU or memory: 9^9^9 previously recursed into an unbounded exponentiation.
MAX_NODES = 64
MAX_DEPTH = 16
MAX_EXPONENT = 8.0
MAX_MAGNITUDE = 1e6
ALLOWED_NAMES = frozenset({"x", "y", "t", "n"})
EXPRESSION_CHARS = re.compile(r"[0-9xytn+\-*/().^ ]+")
EQUATION_CHARS = re.compile(r"[0-9xytn+\-*/().^= ]+")


def _parse(expression, limit=60):
    """Parse restricted arithmetic into an AST, rejecting anything outside the grammar."""
    import ast

    if not isinstance(expression, str) or not expression or len(expression) > limit:
        raise ValueError("expression is empty or too long")
    if not EXPRESSION_CHARS.fullmatch(expression):
        raise ValueError("expression uses unsupported characters")
    tree = ast.parse(expression.replace("^", "**"), mode="eval")
    if sum(1 for _ in ast.walk(tree)) > MAX_NODES:
        raise ValueError("expression is too complex")

    def depth(node, level=0):
        if level > MAX_DEPTH:
            raise ValueError("expression is nested too deeply")
        for child in ast.iter_child_nodes(node):
            depth(child, level + 1)

    depth(tree)
    return tree


def compile_expression(expression):
    """Compile restricted arithmetic into a bounded callable.

    Undefined points (division by zero, overflow, non-finite results) return NaN so a graph
    shows a gap instead of aborting the whole render.
    """
    import ast

    tree = _parse(expression)

    def walk(node):
        if isinstance(node, ast.Expression):
            return walk(node.body)
        if isinstance(node, ast.Constant):
            if isinstance(node.value, bool) or not isinstance(node.value, (int, float)):
                raise ValueError("unsupported constant")
            value = float(node.value)
            if not math.isfinite(value) or abs(value) > MAX_MAGNITUDE:
                raise ValueError("constant out of range")
            return lambda _x: value
        if isinstance(node, ast.Name):
            if node.id not in ALLOWED_NAMES:
                raise ValueError("unsupported name")
            return lambda x: float(x)
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
            operand = walk(node.operand)
            return lambda x: -operand(x)
        if isinstance(node, ast.BinOp):
            left, right = walk(node.left), walk(node.right)
            if isinstance(node.op, ast.Add):
                return lambda x: left(x) + right(x)
            if isinstance(node.op, ast.Sub):
                return lambda x: left(x) - right(x)
            if isinstance(node.op, ast.Mult):
                return lambda x: left(x) * right(x)
            if isinstance(node.op, ast.Div):
                def divide(x):
                    numerator, denominator = left(x), right(x)
                    if denominator == 0:
                        return math.nan
                    try:
                        return numerator / denominator
                    except (ArithmeticError, ValueError):
                        return math.nan
                return divide
            if isinstance(node.op, ast.Pow):
                def power(x):
                    base, exponent = left(x), right(x)
                    if not (math.isfinite(base) and math.isfinite(exponent)):
                        return math.nan
                    if abs(exponent) > MAX_EXPONENT or abs(base) > MAX_MAGNITUDE:
                        return math.nan
                    try:
                        return base ** exponent
                    except (ArithmeticError, ValueError):
                        return math.nan
                return power
        raise ValueError("unsupported expression")

    body = walk(tree)

    def evaluate(x):
        try:
            value = float(body(x))
        except (ArithmeticError, ValueError, TypeError):
            return math.nan
        if not math.isfinite(value) or abs(value) > MAX_MAGNITUDE:
            return math.nan
        return value

    return evaluate


def eval_expression(expression, x):
    """Single-point evaluation, kept for callers that only need one sample."""
    return compile_expression(expression)(x)


# LaTeX is generated, never accepted. Every command that can appear in the output is listed
# here, so a stray backslash from any source is a hard error rather than a TeX primitive.
LATEX_COMMANDS = ("\\frac", "\\cdot", "\\left", "\\right")
LATEX_SAFE = re.compile(r"^(?:[0-9a-zA-Z+\-*/=()., ]|\\frac|\\cdot|\\left|\\right|\^|\{|\})*$")


def _number(value):
    number = float(value)
    if number.is_integer():
        return str(int(number))
    return ("%.6f" % number).rstrip("0").rstrip(".")


def _render(node, parent_precedence=0):
    import ast

    if isinstance(node, ast.Constant):
        return _number(node.value)
    if isinstance(node, ast.Name):
        if node.id not in ALLOWED_NAMES:
            raise ValueError("unsupported name")
        return node.id
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
        return "-" + _render(node.operand, 3)
    if isinstance(node, ast.BinOp):
        if isinstance(node.op, ast.Div):
            body = "\\frac{%s}{%s}" % (_render(node.left), _render(node.right))
            precedence = 2
        elif isinstance(node.op, ast.Pow):
            body = "{%s}^{%s}" % (_render(node.left, 4), _render(node.right))
            precedence = 3
        else:
            symbol = {ast.Add: "+", ast.Sub: "-", ast.Mult: "\\cdot"}[type(node.op)]
            precedence = 1 if isinstance(node.op, (ast.Add, ast.Sub)) else 2
            body = "%s %s %s" % (_render(node.left, precedence), symbol, _render(node.right, precedence + 1))
        return "(%s)" % body if precedence < parent_precedence else body
    raise ValueError("unsupported equation")


def latex_from_expression(text):
    """Turn restricted arithmetic into LaTeX that this module generated itself."""
    if not isinstance(text, str) or len(text) > 120:
        raise ValueError("equation is too long")
    if not EQUATION_CHARS.fullmatch(text.strip()):
        raise ValueError("equation uses unsupported characters")
    sides = text.split("=")
    if len(sides) > 2:
        raise ValueError("an equation may contain at most one =")
    rendered = " = ".join(_render(_parse(side.strip(), 120).body) for side in sides)
    if not LATEX_SAFE.fullmatch(rendered):
        raise ValueError("generated LaTeX failed its safety check")
    return rendered


TEMPLATES = {
    "architecture": architecture,
    "flowchart": flowchart,
    "math-graph": math_graph,
    "statistics": statistics,
    "timeline": timeline,
    "comparison": comparison,
    "neural-network": neural_network,
    "process": process,
}
