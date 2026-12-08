import io
import json
import re
import sys
import tokenize

PRESERVE = re.compile(
    r"^#\s*(?:-\*-.*?coding|type:|noqa|fmt:|pragma:|pyright:|mypy:|ruff:|isort:)"
)


def main() -> None:
    path = sys.argv[1]
    with tokenize.open(path) as handle:
        text = handle.read()
    if text.startswith("\ufeff"):
        text = text[1:]
    lines = text.splitlines(keepends=True)
    starts = [0]
    for line in lines:
        starts.append(starts[-1] + len(line))
    ranges = []
    for token in tokenize.generate_tokens(io.StringIO(text).readline):
        if token.type != tokenize.COMMENT:
            continue
        start_row, start_col = token.start
        end_row, end_col = token.end
        start = starts[start_row - 1] + start_col
        end = starts[end_row - 1] + end_col
        value = text[start:end]
        if start_row == 1 and value.startswith("#!"):
            continue
        if PRESERVE.match(value):
            continue
        ranges.append([start, end])
    json.dump({"ranges": ranges}, sys.stdout)


if __name__ == "__main__":
    main()
