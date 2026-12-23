import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FORMATS, type Format, type Input, type Values } from "../shared/types";
import { build, getInputs, listDesigns } from "./api";
import { Field } from "./Field";
import { Preview, type Model } from "./Preview";

type Fields = Record<string, string>;

const defaults = (inputs: Input[]): Fields => Object.fromEntries(inputs.map((i) => [i.name, String(i.default)]));

// Only changed values are sent, so an untouched design builds exactly as saved.
function changed(inputs: Input[], fields: Fields): Values {
  const values: Values = {};
  for (const input of inputs) {
    const raw = fields[input.name]!;
    const value = input.type === "text" ? raw : Number(raw);
    if (value !== input.default) values[input.name] = value;
  }
  return values;
}

export function App() {
  const [designs, setDesigns] = useState<string[]>([]);
  const [design, setDesign] = useState("");
  const [inputs, setInputs] = useState<Input[]>([]);
  const [fields, setFields] = useState<Fields>({});
  const [model, setModel] = useState<Model | null>(null);
  const [stale, setStale] = useState(false);
  const [status, setStatus] = useState({ text: "Loading…", error: false });
  const [downloading, setDownloading] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const latest = useRef(0); // newest request; older replies are dropped
  const requested = useRef(""); // skips rebuilding what is already on screen

  const report = (error: unknown) => setStatus({ text: (error as Error).message, error: true });
  const valid = () => form.current?.reportValidity() ?? false;

  async function preview(id: string, values: Values) {
    const key = JSON.stringify([id, values]);
    if (key === requested.current) return;
    requested.current = key;
    const request = ++latest.current;
    setStatus({ text: "Building…", error: false });
    setStale(true);
    try {
      const data = await (await build(id, values, "3mf")).arrayBuffer();
      if (request !== latest.current) return;
      setModel({ data, design: id });
      setStale(false);
      setStatus({ text: "", error: false });
    } catch (error) {
      if (request !== latest.current) return;
      report(error); // the old preview stays dimmed
    }
  }

  async function load(id: string) {
    const request = ++latest.current;
    requested.current = "";
    setDesign(id);
    setInputs([]);
    setFields({});
    setModel(null);
    setStatus({ text: "Loading…", error: false });
    try {
      const next = await getInputs(id);
      if (request !== latest.current) return;
      setInputs(next);
      setFields(defaults(next));
      await preview(id, {});
      if (!next.length && latest.current === request + 1) {
        setStatus((s) => (s.text ? s : { text: "This design has no starred parameters.", error: false }));
      }
    } catch (error) {
      if (request === latest.current) report(error);
    }
  }

  useEffect(() => {
    listDesigns().then((list) => {
      setDesigns(list.map((d) => d.id));
      if (list[0]) load(list[0].id);
      else report(new Error("No .sc files in the designs folder."));
    }, report);
  }, []);

  // Rebuild after React has rendered the committed value, so the browser checks what is on screen.
  const [commits, setCommits] = useState(0);
  const commit = () => setCommits((n) => n + 1);
  useEffect(() => {
    if (commits && inputs.length && valid()) preview(design, changed(inputs, fields));
  }, [commits]);

  function submit(event: FormEvent) {
    event.preventDefault();
    requested.current = "";
    if (valid()) preview(design, changed(inputs, fields));
  }

  async function download(format: Format) {
    if (!valid()) return;
    setDownloading(true);
    try {
      const href = URL.createObjectURL(await build(design, changed(inputs, fields), format));
      Object.assign(document.createElement("a"), { href, download: `${design}.${format}` }).click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (error) {
      report(error);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="flex flex-col-reverse md:h-screen md:flex-row">
      <aside className="space-y-4 p-4 md:w-88 md:shrink-0 md:overflow-y-auto md:border-r">
        <div className="grid gap-1.5">
          <Label htmlFor="design">Design</Label>
          <Select value={design} onValueChange={load}>
            <SelectTrigger id="design" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {designs.map((id) => (
                <SelectItem key={id} value={id}>
                  {id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <form ref={form} onSubmit={submit} className="space-y-4">
          {inputs.map((input) => (
            <Field
              key={`${design}:${input.name}`}
              input={input}
              value={fields[input.name] ?? ""}
              onChange={(value) => setFields((current) => ({ ...current, [input.name]: value }))}
              onCommit={commit}
            />
          ))}
          <div className="flex gap-2">
            <Button type="submit">Update preview</Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setFields(defaults(inputs));
                commit();
              }}
            >
              Reset
            </Button>
          </div>
        </form>

        <div className="flex items-center gap-2 text-sm">
          <span>Download</span>
          {(Object.keys(FORMATS) as Format[]).map((format) => (
            <Button key={format} variant="outline" size="sm" disabled={downloading} onClick={() => download(format)}>
              {format.toUpperCase()}
            </Button>
          ))}
        </div>

        <p role="status" className={`text-sm break-words whitespace-pre-wrap ${status.error ? "text-destructive" : ""}`}>
          {status.text}
        </p>
      </aside>

      <main className={`h-[55vh] min-h-0 min-w-0 md:h-auto md:flex-1 ${stale ? "opacity-40" : ""}`}>
        <Preview model={model} />
      </main>
    </div>
  );
}
