"""Build the offline HTML and isolated browser test pages; no dependencies."""
from pathlib import Path


def build():
    source = Path(__file__).resolve().parent
    html = (source / "index.html").read_text(encoding="utf-8")
    html = html.replace(
        '<link rel="stylesheet" href="styles.css">',
        "<style>\n" + (source / "styles.css").read_text(encoding="utf-8") + "\n</style>",
    )
    scripts = []
    for name in ("solver.js", "app.js"):
        html = html.replace(f'<script src="{name}" defer></script>', "")
        scripts.append("<script>\n" + (source / name).read_text(encoding="utf-8") + "\n</script>")
    html = html.replace("</body>", "\n".join(scripts) + "\n</body>")
    output = source.parent / "Clue notebook.html"
    output.write_text(html, encoding="utf-8")

    engine_tests = (
        '<!doctype html><meta charset="utf-8"><title>Casebook solver tests</title>'
        '<pre id="results"></pre><script>'
        + (source / "solver.js").read_text(encoding="utf-8")
        + "\n"
        + (source / "engine-tests.js").read_text(encoding="utf-8")
        + '\ntry { document.getElementById("results").textContent = '
        "JSON.stringify(runClueTests(),null,2); } catch(error) { "
        'document.getElementById("results").textContent = error.stack; }</script>'
    )
    (source / "tests.html").write_text(engine_tests, encoding="utf-8")
    ui_tests = html.replace('const storageKey = "casebook.clue.v1";', 'const storageKey = "casebook.clue.test";')
    test_script = (
        '<pre id="ui-test-results"></pre><script>'
        + (source / "ui-tests.js").read_text(encoding="utf-8")
        + "\nwindow.uiTestRun = runClueUiTests().then(result => { "
        'document.getElementById("ui-test-results").textContent = JSON.stringify(result,null,2); '
        "return result; }).catch(error => { "
        'document.getElementById("ui-test-results").textContent = error.stack; throw error; });</script>'
    )
    (source / "ui-tests.html").write_text(ui_tests.replace("</body>", test_script + "\n</body>"), encoding="utf-8")
    print(f"Built {output.name}: {output.stat().st_size:,} bytes; engine and isolated UI tests ready.")


if __name__ == "__main__":
    build()
