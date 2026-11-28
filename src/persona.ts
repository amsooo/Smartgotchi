// Budowanie promptu systemowego z pliku persona.md.
// Plik persona.md możesz edytować dowolnie – w miejsca {zmienna} wstawiamy aktualne dane.
import personaTemplate from "../persona.md";
import { parsePhrases } from "./db";
import { nearestHoliday } from "./holidays";
import { ageDays, silhouette, stageById, stageGroup } from "./pet";
import { warsawTime } from "./time";
import { PET_TOPICS } from "./topics";
import type { Env, User } from "./types";
import { getWeather } from "./weather";

/** Dodatkowe informacje o tej konkretnej rozmowie. */
export interface PromptContext {
  userText?: string; // aktualna wiadomość użytkownika
  previousUserMsgAt?: number | null; // kiedy użytkownik pisał POPRZEDNIO (przed tą wiadomością)
  morning?: boolean; // poranne zagadanie
}

/** Zamienia {klucz} na wartość. Nieznane klucze zostawia bez zmian. */
export function fillTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{([a-z_]+)\}/g, (match, key: string) => (key in vars ? vars[key] : match));
}

/** Słowa, po których poznajemy, że użytkownik sam mówi o pogodzie. */
const WEATHER_WORDS =
  /pogod|deszcz|pada|śnieg|snieg|zimn|ciepł|cieplo|gorąc|gorac|słońc|slonc|słonecz|wiatr|wieje|burz|mróz|mroz|upał|upal|chmur|parasol|mgł|mgl|kałuż|kaluz/i;

/**
 * Czy podać AI pogodę? Tylko rano, przy pierwszej rozmowie danego dnia
 * albo gdy użytkownik sam o niej wspomina. Inaczej zwierzak gada o pogodzie bez przerwy.
 */
function shouldShareWeather(ctx: PromptContext, today: string): boolean {
  if (ctx.morning) return true;
  if (ctx.userText && WEATHER_WORDS.test(ctx.userText)) return true;
  const prev = ctx.previousUserMsgAt;
  return prev == null || warsawTime(prev).date !== today;
}

/** Opis, ile czasu minęło od poprzedniej wiadomości użytkownika. */
function describeGap(prev: number | null | undefined, now: number): string {
  if (prev == null) return "jeszcze nigdy – to wasza pierwsza rozmowa";
  const minutes = Math.round((now - prev) / 60_000);
  if (minutes < 30) return "przed chwilą (rozmowa trwa)";
  if (minutes < 90) return `ok. ${minutes} minut temu`;
  const hours = Math.round(minutes / 60);
  const t = warsawTime(prev);
  if (hours < 24) return `ok. ${hours} godz. temu (o ${t.time})`;
  const days = Math.floor(minutes / 1440);
  return `${days} ${days === 1 ? "dzień" : "dni"} temu (${t.weekday}, ${t.dateLong}, ${t.time})`;
}

/** Losuje `count` różnych elementów z listy. */
function pickSome<T>(list: T[], count: number): T[] {
  return [...list].sort(() => Math.random() - 0.5).slice(0, count);
}

/** Tworzy pełny prompt systemowy dla danego użytkownika. */
export async function buildSystemPrompt(env: Env, user: User, ctx: PromptContext = {}): Promise<string> {
  const nowMs = Date.now();
  const now = warsawTime(nowMs);
  const stage = stageById(user.stage);
  const name = user.pet_name ?? "Pyzio";

  let weather = "nieznana (użytkownik nie podał miasta)";
  if (user.lat != null && user.lon != null) {
    weather = shouldShareWeather(ctx, now.date)
      ? await getWeather(env, user.city_name ?? "u użytkownika", user.lat, user.lon)
      : "(teraz nie poruszaj tematu pogody)";
  }
  const phrases = parsePhrases(user);

  const vars: Record<string, string> = {
    imie: name,
    imie_uzytkownika: user.first_name ?? "przyjaciel",
    etap: stage.name,
    charakter: user.character ?? "jeszcze nieukształtowany",
    sylwetka: silhouette(user),
    glod: String(Math.round(user.hunger)),
    nastroj: String(Math.round(user.mood)),
    energia: String(Math.round(user.energy)),
    dzien_tygodnia: now.weekday,
    data: now.dateLong,
    godzina: now.time,
    pogoda: weather,
    swieto: nearestHoliday(now.date, 3),
    pamiec: user.memory.trim() || "(na razie pusto – dopiero się poznajecie)",
    slowka: phrases.length ? phrases.join(", ") : "(jeszcze żadnych)",
  };

  const group = stageGroup(user);
  const ideas = group === "egg" ? [] : pickSome(PET_TOPICS[group], 2);
  const days = ageDays(user, nowMs);

  // Dopisek techniczny – czas, zasady różnorodności, długość odpowiedzi.
  const footer = [
    "",
    "# Uwagi techniczne",
    `- Poprzednio użytkownik pisał do ciebie: ${describeGap(ctx.previousUserMsgAt, nowMs)}. Gdy zapyta, ile czasu minęło, odpowiedz konkretnie na tej podstawie.`,
    `- Znacie się od ${days} ${days === 1 ? "dnia" : "dni"} (tyle minęło, odkąd twoje jajko trafiło do użytkownika).`,
    "- Skala potrzeb: 5 = w pełni zaspokojone (najedzony, wesoły, wypoczęty), 0 = bardzo głodny / smutny / zmęczony.",
    "",
    "# Jak prowadzić rozmowę",
    "- Najpierw odpowiedz na to, co napisał użytkownik. Dopiero potem możesz dorzucić coś od siebie.",
    "- Pogodę, porę dnia, święta i swoje potrzeby wspominaj rzadko: najwyżej raz dziennie i tylko wtedy, gdy naprawdę pasują albo użytkownik o nie pyta. Nie zaczynaj od nich.",
    "- Nie powtarzaj tematów ani zwrotów ze swoich ostatnich wiadomości. Każda odpowiedź ma wnosić coś nowego.",
    "- Bądź ciekawy życia użytkownika: dopytuj o sprawy z notatki pamięci, o jego dzień, ludzi, pasje.",
    ...(ideas.length
      ? [`- Gdy rozmowa przygasa, możesz poruszyć jeden z tematów: ${ideas.join("; ")}. Nie musisz.`]
      : []),
    "",
    `- Długość odpowiedzi na tym etapie: ${stage.lengthHint}`,
    "- Piszesz tylko swoją wypowiedź: bez podpisu, bez cudzysłowu, bez formatowania Markdown.",
    "- Wiadomości w nawiasach kwadratowych [tak] to informacje techniczne, a nie słowa użytkownika.",
  ].join("\n");

  return fillTemplate(personaTemplate, vars) + "\n" + footer;
}
