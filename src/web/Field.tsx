import { Input as TextInput } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MAX_TEXT, type Input } from "../shared/types";

interface Props {
  input: Input;
  value: string;
  onChange: (value: string) => void;
  onCommit: () => void;
}

export function Field({ input, value, onChange, onCommit }: Props) {
  const id = `param-${input.name}`;
  const low = input.min ?? input.min_expression;
  const high = input.max ?? input.max_expression;
  const range = low !== undefined || high !== undefined ? `${low ?? ""} to ${high ?? ""}. ` : "";
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>
        {input.name}
        {input.unit && input.unit !== "text" ? ` (${input.unit})` : ""}
      </Label>
      {input.choices ? (
        <Select value={value} onValueChange={(next) => (onChange(next), onCommit())}>
          <SelectTrigger id={id} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {input.choices.map((choice) => (
              <SelectItem key={choice} value={String(choice)}>
                {choice}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <TextInput
          id={id}
          name={input.name}
          required
          {...(input.type === "number"
            ? { type: "number", step: "any", min: input.min, max: input.max }
            : { type: "text", maxLength: MAX_TEXT })}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onCommit}
        />
      )}
      <p className="text-muted-foreground text-xs">{range + input.comment}</p>
    </div>
  );
}
