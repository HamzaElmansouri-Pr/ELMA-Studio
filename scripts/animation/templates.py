"""Trusted Manim templates for the ELMA Animation Studio.

Every template is a fixed function of validated parameters. Nothing here evaluates user or
model supplied source: the renderer only ever passes labels, numbers and colours that the
TypeScript schema has already accepted.
"""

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
    graph = axes.plot(lambda x: eval_expression(data["expression"], x), color=palette["accent"], x_range=[low, high])
    scene.add(axes, graph)
    animations = [Create(axes), Create(graph)]
    if data.get("equation"):
        equation = MathTex(data["equation"], font_size=40, color=palette["fg"]).to_corner(UP + RIGHT, buff=0.6)
        scene.add(equation)
        animations.append(Write(equation))
    return animations


# A tiny arithmetic evaluator: the schema has already restricted the expression to numbers,
# x, + - * / ( ) and ^, and Python's ast keeps it that way instead of calling eval().
def eval_expression(expression, x):
    import ast
    import operator

    operators = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
                 ast.Div: operator.truediv, ast.Pow: operator.pow, ast.USub: operator.neg}

    def walk(node):
        if isinstance(node, ast.Expression):
            return walk(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            return float(node.value)
        if isinstance(node, ast.Name) and node.id == "x":
            return float(x)
        if isinstance(node, ast.BinOp) and type(node.op) in operators:
            return operators[type(node.op)](walk(node.left), walk(node.right))
        if isinstance(node, ast.UnaryOp) and type(node.op) in operators:
            return operators[type(node.op)](walk(node.operand))
        raise ValueError("unsupported expression")

    return walk(ast.parse(expression.replace("^", "**"), mode="eval"))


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
