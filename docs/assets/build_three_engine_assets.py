#!/usr/bin/env python3
"""Build the three README engine diagrams using only the standard library.

These are workflow explanations of README.md#three-engines, not new results.
Run from any directory; --check compares the published SVGs byte for byte.
No models, experiments, hardware, subprocesses, or network services are called.
"""

from __future__ import annotations

import argparse
from html import escape
from pathlib import Path


HERE = Path(__file__).resolve().parent
BG = "#070d17"
PANEL = "#101b2b"
LINE = "#2a3b51"
TEXT = "#f2f6ff"
MUTED = "#adbbce"
CYAN = "#32c7eb"
GREEN = "#67dcb4"
AMBER = "#efc479"
PURPLE = "#b48aff"
RED = "#f18491"


class Figure:
    def __init__(self, height: int, title: str, description: str) -> None:
        self.height = height
        self.parts = [
            f'<svg xmlns="http://www.w3.org/2000/svg" width="960" height="{height}" '
            f'viewBox="0 0 960 {height}" role="img" aria-labelledby="title description">',
            f'<title id="title">{escape(title)}</title>',
            f'<desc id="description">{escape(description)}</desc>',
            '<defs>',
        ]
        for name, color in (("cyan", CYAN), ("green", GREEN), ("amber", AMBER),
                            ("purple", PURPLE), ("red", RED), ("muted", MUTED)):
            self.parts.append(
                f'<marker id="arrow-{name}" viewBox="0 0 10 10" refX="9" refY="5" '
                f'markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
                f'<path d="M0 0L10 5L0 10z" fill="{color}"/></marker>'
            )
        self.parts.append('</defs>')
        self.rect(1, 1, 958, height - 2, fill=BG, radius=18)

    def rect(self, x, y, width, height, *, fill=PANEL, stroke=LINE, radius=12, dashed=False):
        dash = ' stroke-dasharray="6 5"' if dashed else ''
        self.parts.append(
            f'<rect x="{x}" y="{y}" width="{width}" height="{height}" rx="{radius}" '
            f'fill="{fill}" stroke="{stroke}"{dash}/>'
        )

    def text(self, x, y, value, size=16, color=TEXT, weight=400, anchor="start"):
        self.parts.append(
            f'<text x="{x}" y="{y}" font-family="Helvetica,Arial,sans-serif" '
            f'font-size="{size}" font-weight="{weight}" fill="{color}" '
            f'text-anchor="{anchor}">{escape(value)}</text>'
        )

    def path(self, data, color="cyan", *, arrow=True, dashed=False):
        colors = {"cyan": CYAN, "green": GREEN, "amber": AMBER, "purple": PURPLE,
                  "red": RED, "muted": MUTED}
        marker = f' marker-end="url(#arrow-{color})"' if arrow else ''
        dash = ' stroke-dasharray="6 5"' if dashed else ''
        self.parts.append(
            f'<path d="{data}" fill="none" stroke="{colors[color]}" stroke-width="2" '
            f'stroke-linejoin="round"{dash}{marker}/>'
        )

    def header(self, kicker, title, subtitle, color):
        self.text(36, 36, kicker, 13, color, 700)
        self.text(36, 77, title, 29, TEXT, 700)
        self.text(36, 106, subtitle, 16, MUTED)

    def node(self, x, y, width, height, title, lines=(), color=CYAN):
        self.rect(x, y, width, height, stroke=color)
        self.text(x + width / 2, y + 32, title, 18, color, 700, "middle")
        for i, line in enumerate(lines):
            self.text(x + width / 2, y + 58 + i * 20, line, 14, TEXT, 400, "middle")

    def finish(self):
        return "\n".join(self.parts + ['</svg>', ''])


def nano() -> str:
    f = Figure(610, "Engine 1: Nano adaptive energy tokenizer",
        "A saved Model 1 halt becomes a bounded set of tool-call choices. Nano assigns "
        "each choice a hand-written energy estimate without seeing the answer. The "
        "classical engine tries a candidate. Miss, colder, or warmer feedback narrows "
        "the next search; a verifier-confirmed hit stops it. The lockpick's scripted "
        "reader reached verified claims in about two tries versus about twenty-three "
        "for random search, but PL1 showed no lift over random hints with Model 1. "
        "The score is hand-written for one lane; this is not a learned general tokenizer.")
    f.header("ENGINE 1 / NANO", "Turn a saved halt into a small search.",
             "Describe the choices, score them, and adapt from observed feedback.", CYAN)
    f.rect(244, 137, 456, 188, fill="#0b1724", stroke="#24516a")
    f.text(268, 160, "NANO / SEARCH REPRESENTATION", 12, CYAN, 700)
    f.node(36, 184, 184, 108, "Saved halt", ("Pin + tool-call context", "Model 1 is stuck"), MUTED)
    f.node(268, 184, 184, 108, "Bounded choices", ("Which tool calls", "should the pin hold?"))
    f.node(500, 184, 184, 108, "Energy per choice", ("Hand-written estimate", "Answer stays hidden"))
    f.node(732, 184, 184, 108, "Try + score", ("Classical engine", "See Engine 2 below"), GREEN)
    f.path("M222 238H260")
    f.path("M454 238H492")
    f.path("M686 238H724")
    f.path("M824 294V340", "green", arrow=False)
    f.path("M824 340H360V294", "cyan")
    f.text(572, 365, "miss / colder / warmer → narrow the next try", 14, CYAN, 400, "middle")
    f.path("M824 340V410", "green")
    f.text(840, 389, "hit", 14, GREEN, 700)
    f.node(732, 418, 184, 68, "Verified hit → stop", ("Verifier must confirm",), GREEN)
    f.rect(36, 418, 648, 68)
    f.text(56, 446, "Features, not list position", 18, CYAN, 700)
    f.text(56, 470, "Use halt features and observed feedback to refine the next candidate.", 14, MUTED)
    f.rect(36, 514, 880, 72)
    f.text(56, 538, "CURRENT EVIDENCE / SCRIPTED READER AND MODEL 1 ARE DIFFERENT TESTS", 12, AMBER, 700)
    f.text(56, 560, "Scripted reader: ≈2 tries vs ≈23 random. Model 1 (PL1): no lift over random hints.", 15)
    f.text(56, 579, "The score is hand-written for this lane. See the surrounding text for counts and controls.", 13, MUTED)
    return f.finish()


def brute_force() -> str:
    f = Figure(790, "Engine 2: classical brute-force candidate execution and verification",
        "Nano's candidate queue feeds one candidate at a time into a tool-call replay "
        "and blind scoring loop. Miss, colder, or warmer feedback advances to another "
        "candidate while candidates and the thirty-two-try budget remain. A candidate "
        "hit goes to a scripted reader and an independent verifier. Only a confirmed "
        "claim stops with a hit; failed verification returns to the remaining budget. "
        "Exhaustion stops without a hit. No model runs inside the engine. An optional "
        "quantum sampler is not wired into this loop. The separate R1 CPU example "
        "checks all 65,536 keep-or-park combinations of a sixteen-pin block.")
    f.header("ENGINE 2 / CLASSICAL SEARCH", "Try candidates. Verify the hit.",
             "No model inside the search loop; at most 32 candidate attempts.", GREEN)
    f.node(36, 164, 232, 96, "Candidate queue", ("Nano’s bounded choices",), CYAN)
    f.node(364, 164, 232, 96, "Replay tool calls", ("Apply one candidate to the pin",), GREEN)
    f.node(692, 164, 232, 96, "Blind feedback", ("miss, colder, warmer", "or a candidate hit"), GREEN)
    f.path("M270 212H356", "green")
    f.path("M598 212H684", "green")
    f.path("M808 262V466", "green")
    f.text(820, 446, "candidate hit", 14, GREEN, 700)
    f.path("M808 378H604", "amber")
    f.text(792, 356, "miss / colder / warmer", 14, AMBER, 400, "end")
    f.node(364, 330, 232, 96, "More attempts?", ("Candidates left and <32 tries",), AMBER)
    f.path("M480 328V292H152V262", "amber")
    f.text(494, 315, "yes", 14, AMBER, 700)
    f.node(36, 330, 232, 96, "Stop without a hit", ("Queue empty or cap reached",), MUTED)
    f.path("M362 378H276", "muted")
    f.text(320, 366, "no", 14, MUTED, 700, "middle")
    f.node(692, 474, 232, 100, "Scripted reader", ("Makes a claim", "from the candidate"), PURPLE)
    f.node(364, 474, 232, 100, "Independent verifier", ("Checks the claim",), AMBER)
    f.path("M690 524H604", "purple")
    f.node(36, 474, 232, 100, "Verified claim", ("Stop with a hit",), GREEN)
    f.path("M362 524H276", "green")
    f.text(320, 512, "pass", 14, GREEN, 700, "middle")
    f.path("M480 472V434", "amber")
    f.text(496, 453, "not verified", 13, AMBER)
    f.rect(36, 620, 432, 106)
    f.text(56, 647, "CLASSICAL NOW", 13, GREEN, 700)
    f.text(56, 674, "Tool replay, scoring, and verification run on CPU.", 14)
    f.text(56, 698, "An energy estimate is not a verified claim.", 14, MUTED)
    f.rect(492, 620, 432, 106, stroke=AMBER, dashed=True)
    f.text(512, 647, "OPTIONAL / NOT WIRED", 13, AMBER, 700)
    f.text(512, 674, "A quantum sampler could propose candidates.", 14)
    f.text(512, 698, "No quantum result is shown in this loop.", 14, MUTED)
    f.text(36, 761, "Separate R1 example: 16-pin blocks; all 65,536 keep-or-park combinations checked on CPU.", 14, MUTED)
    return f.finish()


def aqrc() -> str:
    f = Figure(924, "Engine 3: AQRC checked reconstruction of toy-network steps",
        "AQRC observes a trained toy network and proposes an internal step. A step "
        "must repeat across retraining, do the same job, and affect the output when "
        "broken. Failing any check rejects the step. Passing steps receive an "
        "implementation choice: bypass, a linear map, a low-rank map, or a simulated "
        "three-qubit circuit. Each route is judged against a same-size classical "
        "baseline and must match the original behavior before being kept as a "
        "standalone part. Classical routes often win. These are toy-network results "
        "on a classical simulator; AQRC has not compiled a Model 1 step or run on "
        "quantum hardware. The separate IBM joint5 compiler pilot is a different result.")
    f.header("ENGINE 3 / AQRC / ATLAS", "Rebuild the steps that survive the checks.",
             "Toy-network reconstruction with classical and simulated quantum options.", PURPLE)
    f.node(36, 164, 232, 96, "Trained toy network", ("Parity · addition · small 3-SAT",), MUTED)
    f.node(364, 164, 232, 96, "Candidate internal step", ("Observe the trained network",), PURPLE)
    f.rect(692, 164, 232, 166, stroke=PURPLE)
    f.text(808, 197, "Three checks", 18, PURPLE, 700, "middle")
    for i, line in enumerate(("Repeats across retraining", "Does the same job", "Breaking it breaks output")):
        f.text(808, 231 + i * 30, line, 14, TEXT, 400, "middle")
    f.path("M270 212H356", "purple")
    f.path("M598 212H684", "purple")
    f.path("M690 296H152V362", "red")
    f.text(450, 286, "any check fails", 14, RED, 400, "middle")
    f.node(36, 370, 232, 84, "Reject this step", ("No reconstruction admitted",), RED)
    f.path("M808 332V362", "purple")
    f.text(822, 353, "pass", 13, PURPLE, 700)
    f.node(692, 370, 232, 84, "Choose implementation", ("Classical routes often win",), PURPLE)
    f.path("M808 456V472H624V478", "purple")
    f.rect(324, 486, 600, 176, fill="#15152a", stroke="#4d3a70")
    f.text(344, 513, "ADAPTIVE ROUTING / ALTERNATIVES", 12, PURPLE, 700)
    routes = (("Bypass", ("Pass", "through"), CYAN),
              ("Linear", ("Full", "map"), CYAN),
              ("Low rank", ("Compressed", "map"), CYAN),
              ("3 qubits", ("Simulated", "circuit"), PURPLE))
    for i, (title, lines, color) in enumerate(routes):
        f.node(344 + i * 142, 534, 132, 104, title, lines, color)
    f.node(36, 534, 232, 104, "Matched comparison", ("Same-size classical baseline",), AMBER)
    f.path("M322 586H276", "amber")
    f.path("M152 640V674H480V698", "amber")
    f.node(364, 706, 232, 92, "Matches original?", ("Check the behavior",), AMBER)
    f.node(36, 706, 232, 92, "Discard reconstruction", ("Fidelity check failed",), RED)
    f.path("M362 752H276", "red")
    f.text(320, 740, "no", 14, RED, 700, "middle")
    f.node(692, 706, 232, 92, "Standalone part", ("Runs without the", "full toy network"), GREEN)
    f.path("M598 752H684", "green")
    f.text(644, 740, "yes", 14, GREEN, 700, "middle")
    f.rect(36, 830, 888, 68)
    f.text(56, 856, "STATUS / Toy networks on a classical simulator; AQRC has not compiled Model 1.", 15, AMBER)
    f.text(56, 880, "No AQRC hardware run. The separate IBM joint5 compiler pilot is a different result.", 14, MUTED)
    return f.finish()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Check byte-for-byte reproducibility")
    args = parser.parse_args()
    figures = {
        "engine-nano-tokenizer.svg": nano(),
        "engine-classical-search.svg": brute_force(),
        "engine-aqrc-reconstruction.svg": aqrc(),
    }
    different = []
    for name, content in figures.items():
        path = HERE / name
        if args.check:
            if not path.exists() or path.read_bytes() != content.encode("utf-8"):
                different.append(name)
        else:
            path.write_text(content, encoding="utf-8", newline="\n")
    if different:
        parser.exit(1, "Out of date: " + ", ".join(different) + "\n")
    print(("Checked" if args.check else "Built") + " three engine diagrams.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
