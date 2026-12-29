// HTTP side of the backend, plus the settings that choose real or mock.
import type { Turn } from "./callClient";
import { MOCK_SCENARIOS, mockReport } from "./mock";

export const MOCK = process.env.NEXT_PUBLIC_MOCK === "1";
export const BACKEND_WS = process.env.NEXT_PUBLIC_BACKEND_WS ?? "ws://localhost:8000/ws";
// ws://host/ws -> http://host, wss://host/ws -> https://host
const BACKEND_HTTP = BACKEND_WS.replace(/^ws/, "http").replace(/\/ws\/?$/, "");

// Typed on the brief page before each call; the backend checks it before spending credits.
// Kept in memory only, for the call, its reconnects and its report. Never stored in the browser.
let typedCode = "";
export const accessCode = () => typedCode;
export const saveAccessCode = (code: string) => {
  typedCode = code.trim();
  localStorage.removeItem("accessCode"); // left behind by earlier versions
};

export type Scenario = {
  id: string;
  title: string;
  product: { name: string; what_it_does: string; price: string; how_it_helps?: string[] };
  rep_goal: string;
  buyer: { name: string; role: string; situation: string };
  languages: string[];
};

export type ReportRequest = { scenario: string; language: string; difficulty: string; history: Turn[]; ended_by: "buyer" | "rep" };

export type Report = {
  score: number;
  outcome: "demo_booked" | "not_booked" | "hung_up";
  summary: string;
  skills: { id: string; score: number | null }[]; // out of 10; null means the call gave no chance to show it
  checks: { id: string; turn_index: number | null; quality: "clear" | "weak" | null }[]; // null means missed
  strengths: { text: string; turn_index: number }[];
  points: { skill: string; mistake: string; fix: string; try_saying: string | null; turn_index: number | null }[];
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BACKEND_HTTP + path, init);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(typeof body?.detail === "string" ? body.detail : `Backend error ${res.status}`);
  }
  return res.json();
}

export async function getScenarios(): Promise<Scenario[]> {
  const scenarios: Scenario[] = MOCK ? MOCK_SCENARIOS : await request("/scenarios");
  // A word joiner after the hyphen keeps "7-day" on one line
  return scenarios.map((s) => ({ ...s, rep_goal: s.rep_goal.replace(/(\d-)(?=\w)/g, "$1\u2060") }));
}

export async function getReport(body: ReportRequest): Promise<Report> {
  if (MOCK) return mockReport(body);
  return request("/report", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Access-Code": accessCode() },
    body: JSON.stringify(body),
  });
}
