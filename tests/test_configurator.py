import json
import os
import pathlib
import shutil
import threading
import unittest
import urllib.error
import urllib.request

from configurator.__main__ import server
from configurator.cad import Designs, InputError, describe, expressions, number

EXAMPLES = pathlib.Path(__file__).parent.parent / "examples"
CLI = shutil.which(os.environ.get("SOLIDCRAFT_CLI", "solidcraft-cli"))


def param(name, expression, unit="mm", uses=(), favorite=False):
    return {"name": name, "expression": expression, "unit": unit, "source": "user",
            "uses": list(uses), "favorite": favorite, "comment": ""}


class Inputs(unittest.TestCase):
    def test_only_literal_values_are_inputs(self):
        found = describe([param("a", "5 mm"), param("b", "a*2", uses=["a"]),
                          param("c", "sqrt(4 mm)"), param("t", "HI", "text")], [], all_params=True)
        self.assertEqual([i["name"] for i in found], ["a", "t"])

    def test_only_starred_unless_all_params(self):
        parameters = [param("a", "5 mm"), param("b", "1 mm", favorite=True)]
        self.assertEqual([i["name"] for i in describe(parameters, [])], ["b"])
        self.assertEqual([i["name"] for i in describe(parameters, [], all_params=True)], ["a", "b"])
        self.assertEqual(describe([param("a", "5 mm")], []), [])

    def test_formula_bound_is_reported_not_applied(self):
        rule = {"condition": {"type": "always"}, "effect": {
            "type": "parameter_range", "parameter": "a", "minimum": "low", "maximum": "9 mm"}}
        [item] = describe([param("a", "5 mm", favorite=True)], [rule])
        self.assertEqual((item["min_expression"], item["max"]), ("low", 9.0))

    def test_number_rejects_other_units_and_formulas(self):
        self.assertEqual(number("-.5 mm", "mm"), -0.5)
        self.assertIsNone(number("1 in", "mm"))
        self.assertIsNone(number("2*3", ""))

    def test_values_cannot_carry_formulas(self):
        inputs = describe([param("a", "5 mm"), param("t", "HI", "text")], [], all_params=True)
        self.assertEqual(expressions(inputs, {"a": 0.0000001, "t": "a*2"}), {"a": "0 mm", "t": "a*2"})
        for bad in ({"a": "a*2"}, {"a": True}, {"a": float("nan")}, {"zz": 1}, {"t": "x\ny"}, {"t": " "}, []):
            with self.subTest(bad=bad), self.assertRaises(InputError):
                expressions(inputs, bad)


@unittest.skipUnless(CLI, "set SOLIDCRAFT_CLI to run the rebuild tests")
class Server(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = server(Designs(EXAMPLES, CLI), "127.0.0.1", 0, 2)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        cls.url = f"http://127.0.0.1:{cls.httpd.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def call(self, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(self.url + path, data, {"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request) as response:
                return response.status, response.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def build(self, values, fmt="stl"):
        return self.call("/api/designs/name-plate/build", {"values": values, "format": fmt})

    def test_lists_inputs_with_rules(self):
        status, body = self.call("/api/designs/name-plate")
        found = {p["name"]: p for p in json.loads(body)["parameters"]}
        self.assertEqual(status, 200)
        self.assertEqual(sorted(found), ["hole_d", "width"])
        self.assertEqual((found["width"]["min"], found["width"]["max"]), (20, 80))
        self.assertEqual(found["hole_d"]["choices"], [3, 4, 5])

    def test_values_change_the_model_and_leave_the_file_alone(self):
        saved = (EXAMPLES / "name-plate.sc").read_bytes()
        default, wide = self.build({}), self.build({"width": 60})
        self.assertEqual((default[0], wide[0]), (200, 200))
        self.assertNotEqual(default[1], wide[1])
        self.assertEqual((EXAMPLES / "name-plate.sc").read_bytes(), saved)

    def test_unstarred_needs_all_params(self):
        self.assertEqual(self.build({"depth": 20})[0], 400)
        opened = Designs(EXAMPLES, CLI, all_params=True)
        self.assertIn("depth", [p["name"] for p in opened.inputs("name-plate")])
        self.assertTrue(opened.build("name-plate", {"depth": 20}, "stl"))

    def test_every_format(self):
        for fmt, magic in (("3mf", b"PK"), ("step", b"ISO-10303-21")):
            status, body = self.build({}, fmt)
            self.assertEqual((status, body[:len(magic)]), (200, magic))

    def test_design_rules_are_enforced(self):
        status, body = self.build({"width": 200})
        self.assertEqual(status, 400)
        self.assertIn("width must be between 20 mm and 80 mm", json.loads(body)["error"])

    def test_refusals(self):
        self.assertEqual(self.build({}, "exe")[0], 400)
        self.assertEqual(self.call("/api/designs/..%2Fname-plate")[0], 404)
        self.assertEqual(self.call("/%2e%2e/cad.py")[0], 404)


if __name__ == "__main__":
    unittest.main()
