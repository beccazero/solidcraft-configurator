import type { Format, Input, Values } from "../shared/types";

async function request(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, init);
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `request failed (${response.status})`);
  }
  return response;
}

const designUrl = (id: string) => `/api/designs/${encodeURIComponent(id)}`;

export const listDesigns = async () => (await (await request("/api/designs")).json()) as { id: string }[];

export const getInputs = async (id: string) =>
  ((await (await request(designUrl(id))).json()) as { parameters: Input[] }).parameters;

export const build = async (id: string, values: Values, format: Format) =>
  (
    await request(`${designUrl(id)}/build`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ values, format }),
    })
  ).blob();
