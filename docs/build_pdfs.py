from pathlib import Path
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Preformatted, PageBreak

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "output" / "pdf"
OUT.mkdir(parents=True, exist_ok=True)

styles = getSampleStyleSheet()
styles.add(ParagraphStyle(
    name="CoverTitle", parent=styles["Title"], alignment=TA_CENTER,
    fontSize=26, leading=32, textColor=colors.HexColor("#0f172a"),
    spaceAfter=12,
))
styles.add(ParagraphStyle(
    name="CoverSubtitle", parent=styles["Normal"], alignment=TA_CENTER,
    fontSize=13, leading=18, textColor=colors.HexColor("#475569"),
    spaceAfter=24,
))
styles.add(ParagraphStyle(
    name="H1Custom", parent=styles["Heading1"], fontSize=17, leading=22,
    textColor=colors.HexColor("#0f172a"), spaceBefore=12, spaceAfter=7,
))
styles.add(ParagraphStyle(
    name="H2Custom", parent=styles["Heading2"], fontSize=12.5, leading=16,
    textColor=colors.HexColor("#1e3a8a"), spaceBefore=9, spaceAfter=5,
))
styles.add(ParagraphStyle(
    name="BodyCustom", parent=styles["BodyText"], fontSize=9.3, leading=13,
    spaceAfter=5,
))
styles.add(ParagraphStyle(
    name="BulletCustom", parent=styles["BodyText"], fontSize=9.3, leading=13,
    leftIndent=14, firstLineIndent=-8, spaceAfter=3,
))

def esc(text):
    return (text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"))

def make_story(markdown, title):
    story = [Paragraph(esc(title), styles["CoverTitle"]),
             Paragraph("Self-hosted pull-request preview environments for Docker Compose and GitHub Actions", styles["CoverSubtitle"]),
             Spacer(1, 4 * mm)]
    in_code = False
    code_lines = []
    for raw in markdown.splitlines():
        line = raw.rstrip()
        if line.startswith("```"):
            if in_code:
                story.append(Preformatted("\n".join(code_lines), styles["Code"]))
                story.append(Spacer(1, 3))
                code_lines = []
                in_code = False
            else:
                in_code = True
            continue
        if in_code:
            code_lines.append(line)
            continue
        if not line:
            story.append(Spacer(1, 2))
        elif line.startswith("### "):
            story.append(Paragraph(esc(line[4:]), styles["H2Custom"]))
        elif line.startswith("## "):
            story.append(Paragraph(esc(line[3:]), styles["H1Custom"]))
        elif line.startswith("# "):
            story.append(Paragraph(esc(line[2:]), styles["H1Custom"]))
        elif line.startswith("- "):
            story.append(Paragraph("• " + esc(line[2:]), styles["BulletCustom"]))
        elif line.startswith("| ") or line.startswith("```"):
            story.append(Paragraph(esc(line), styles["BodyCustom"]))
        else:
            story.append(Paragraph(esc(line), styles["BodyCustom"]))
    return story

def footer(canvas, doc):
    canvas.saveState()
    canvas.setStrokeColor(colors.HexColor("#cbd5e1"))
    canvas.line(18 * mm, 14 * mm, 192 * mm, 14 * mm)
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(colors.HexColor("#64748b"))
    canvas.drawString(18 * mm, 9 * mm, "PRView documentation")
    canvas.drawRightString(192 * mm, 9 * mm, f"Page {doc.page}")
    canvas.restoreState()

def build(filename, source_files, title):
    text = "\n\n".join((ROOT / source).read_text(encoding="utf-8") for source in source_files)
    doc = SimpleDocTemplate(
        str(OUT / filename), pagesize=A4,
        rightMargin=18 * mm, leftMargin=18 * mm,
        topMargin=16 * mm, bottomMargin=19 * mm,
        title=title, author="PRView",
    )
    doc.build(make_story(text, title), onFirstPage=footer, onLaterPages=footer)

build("PRView-Project-Guide.pdf", ["docs/PRVIEW_GUIDE.md"], "PRView Project Guide")
build("PRView-Security-Operations.pdf", ["docs/SECURITY.md", "docs/OPERATIONS.md"], "PRView Security and Operations")
build("PRView-Global-Access.pdf", ["docs/GLOBAL_ACCESS.md"], "PRView Global Access Guide")
