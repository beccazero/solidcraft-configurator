"""Reads a design's inputs and rebuilds it with solidcraft-cli.

Only values a person typed are inputs: user parameters whose expression is a plain
number or text. If any of those is marked favorite in SolidCraft, only favorites show.
"""
import json
import logging
import math
import pathlib
import re
import subprocess
import tempfile

FORMATS = {"3mf": "model/3mf", "stl": "model/stl", "step": "model/step"}
LITERAL = re.compile(r"^\s*(-?(?:\d+(?:\.\d*)?|\.\d+))\s*(mm|cm|m|in|ft|deg|rad)?\s*$")
MAX_TEXT = 200
log = logging.getLogger("configurator")


class InputError(Exception):
    """The request cannot be built. The message is shown to the user."""


class Busy(Exception):
    pass


def number(expression, unit):
    """The value of a literal expression in the given unit, else None."""
    m = LITERAL.match(str(expression))
    if not m or (m[2] or unit) != unit:
        return None
    return float(m[1])


def describe(parameters, rules):
    """Turn parameters.list and config.rules replies into the public input list."""
    active = [r["effect"] for r in rules
              if r.get("enabled", True) and r["condition"]["type"] == "always"]
    inputs = []
    for p in parameters:
        if p["source"] != "user" or p.get("uses"):
            continue
        unit = p["unit"]
        item = {"name": p["name"], "unit": unit, "comment": p.get("comment") or "",
                "favorite": bool(p.get("favorite"))}
        if unit == "text":
            item.update(type="text", default=p["expression"])
        else:
            default = number(p["expression"], unit)
            if default is None:
                continue
            item.update(type="number", default=default)
        for effect in active:
            if effect.get("parameter") != p["name"]:
                continue
            if effect["type"] == "parameter_range":
                for key, bound in (("min", effect.get("minimum")), ("max", effect.get("maximum"))):
                    if bound is None:
                        continue
                    value = number(bound, unit)
                    # A formula such as `length_min` moves with other inputs: show it, don't enforce it here.
                    item[key if value is not None else key + "_expression"] = value if value is not None else bound
            elif effect["type"] == "allow_parameter_values":
                choices = [number(e, unit) for e in effect["expressions"]]
                if None not in choices:
                    item.update(type="choice", choices=choices)
        inputs.append(item)
    if any(i["favorite"] for i in inputs):
        inputs = [i for i in inputs if i["favorite"]]
    for i in inputs:
        del i["favorite"]
    return inputs


def expressions(inputs, values):
    """Validate submitted values and write them as SolidCraft expressions."""
    if not isinstance(values, dict):
        raise InputError("values must be an object")
    known = {i["name"]: i for i in inputs}
    result = {}
    for name, value in values.items():
        item = known.get(name)
        if item is None:
            raise InputError(f"unknown parameter: {name}")
        if item["type"] == "text":
            if not isinstance(value, str) or len(value) > MAX_TEXT or not value.isprintable():
                raise InputError(f"{name} must be one line of text, up to {MAX_TEXT} characters")
            if not value.strip():
                raise InputError(f"{name} cannot be empty")
            result[name] = value
            continue
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not abs(value) <= 1e9:
            raise InputError(f"{name} must be a number")
        if item["type"] == "choice" and not any(math.isclose(value, c) for c in item["choices"]):
            raise InputError(f"{name} must be one of {', '.join(f'{c:g}' for c in item['choices'])}")
        text = f"{value:.6f}".rstrip("0").rstrip(".")
        result[name] = f"{text} {item['unit']}".strip()
    return result


def explain(error, parameters, rules):
    """Add the design's own wording to a CLI error: rule limits and parameter comments."""
    notes = []
    for name in re.findall(r"`([^`]+)`", error):
        for r in rules:
            e = r["effect"]
            if name in (r["id"], r.get("name")) and e["type"] == "parameter_range":
                notes.append(f"{e['parameter']} must be between {e.get('minimum', '-')} and {e.get('maximum', '-')}")
        for p in parameters:
            if p["name"] == name and p.get("comment"):
                notes.append(f"{name}: {p['comment']}")
    return "\n".join([*dict.fromkeys(notes), error])


class Designs:
    """The .sc files in one folder. Nothing outside that folder can be named."""

    def __init__(self, folder, cli="solidcraft-cli", timeout=60):
        self.folder = pathlib.Path(folder).resolve()
        self.cli = cli
        self.timeout = timeout
        self._cache = {}

    def paths(self):
        return {p.stem: p for p in sorted(self.folder.glob("*.sc")) if p.is_file()}

    def path(self, design):
        try:
            return self.paths()[design]
        except KeyError:
            raise LookupError(f"no such design: {design}") from None

    def _run(self, design, steps, *args):
        with tempfile.TemporaryDirectory() as tmp:
            script = pathlib.Path(tmp) / "steps.json"
            script.write_text(json.dumps(steps))
            command = [self.cli, "run", str(script), "--in", str(design), *args]
            try:
                done = subprocess.run(command, cwd=tmp, capture_output=True, text=True, timeout=self.timeout)
            except subprocess.TimeoutExpired:
                raise InputError(f"the rebuild took longer than {self.timeout} seconds") from None
        warnings = [line for line in done.stderr.splitlines() if "warning:" in line]
        if warnings:
            log.warning("%s", "\n".join(warnings))
        return done

    def _inspect(self, design):
        path = self.path(design)
        stamp = path.stat().st_mtime_ns
        if self._cache.get(design, (None,))[0] != stamp:
            steps = [{"command": "parameters.list", "params": {}}, {"command": "config.rules", "params": {}}]
            done = self._run(path, steps, "--results")
            if done.returncode:
                raise RuntimeError(f"cannot read {path.name}: {done.stderr.strip()}")
            listed, ruled = json.loads(done.stdout)
            self._cache[design] = (stamp, listed["parameters"], ruled["rules"])
        return self._cache[design][1:]

    def inputs(self, design):
        return describe(*self._inspect(design))

    def build(self, design, values, fmt):
        """Return the rebuilt design as bytes. The design file is never written."""
        if fmt not in FORMATS:
            raise InputError(f"format must be one of {', '.join(FORMATS)}")
        parameters, rules = self._inspect(design)
        changes = expressions(describe(parameters, rules), values)
        steps = [{"command": "parameters.change", "params": {"changes": changes}}] if changes else []
        with tempfile.TemporaryDirectory() as tmp:
            out = pathlib.Path(tmp) / f"model.{fmt}"
            done = self._run(self.path(design), steps, "--out", str(out), "--quiet")
            if done.returncode or not out.is_file():
                errors = [line for line in done.stderr.splitlines() if "warning:" not in line]
                raise InputError(explain("\n".join(errors).strip() or "the rebuild failed", parameters, rules))
            return out.read_bytes()
