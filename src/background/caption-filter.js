
const STANDALONE_HALLUCINATIONS = [
  "the end",
  "end",
  "fin",
  "конец",
  "конец фильма",
  "you",
  "thank you",
  "thanks",
  "thank you for watching",
  "thanks for watching",
  "thank you so much for watching",
  "thanks so much for watching",
  "спасибо за просмотр",
  "subscribe",
  "please subscribe",
  "subscribe to our channel",
  "подписывайтесь",
  "подписывайтесь на канал",
  "subtitles by",
  "captioned by",
  "translated by",
  "субтитры",
  "перевод",
  "to be continued",
  "продолжение следует",
  "see you next time",
  "see you soon",
  "до встречи",
  "пока",
  "bye",
  "bye bye",
  "goodbye",
  "silence",
  "тишина",
  "музыка",
  "music",
  "applause",
  "аплодисменты",
  "vielen dank",
  "danke",
  "danke schön",
  "vielen dank fürs zuschauen",
  "danke fürs zuschauen",
  "vielen dank für's zuschauen",
  "bis zum nächsten mal",
  "tschüss",
  "musik",
  "applaus",
  "untertitel",
  "gracias",
  "muchas gracias",
  "gracias por ver el video",
  "gracias por ver el vídeo",
  "gracias por ver",
  "hasta la próxima",
  "música",
  "aplausos",
  "subtítulos",
  "grazie",
  "grazie a tutti",
  "grazie per la visione",
  "grazie per aver guardato",
  "alla prossima",
  "musica",
  "applausi",
  "sottotitoli",
  "obrigado",
  "obrigada",
  "muito obrigado",
  "obrigado por assistir",
  "até a próxima",
  "legendas"
];
const CREDIT_PATTERNS = [
  /amara\.org/i,
  /dimatorzok/i,
  /^\s*(subtitles|captions|transcription|translation)\s+(by|made by|provided by)\b/i,
  /^\s*(субтитры|редактор субтитров|корректор)(?![\p{L}])/iu,
  /^\s*untertitel(ung)?\s+(von|der|des|durch|im auftrag)\b/i,
  /im auftrag des zdf/i,
  /^\s*subt[ií]tulos\s+(por|de|realizados|creados|hechos)(?![\p{L}])/iu,
  /^\s*sottotitoli\s+(di|a cura|creati|e revisione)(?![\p{L}])/iu,
  /^\s*legendas\s+(por|pela|da|de)(?![\p{L}])/iu
];
const CREDIT_MAX_LENGTH = 80;
const BRACKETED = /[\[(（][^\])）]{0,40}[\])）]/g;
const MUSIC_MARKS = /[♪♫\u{1F3B5}\u{1F3B6}*]+/gu;
const LETTER_RUN = /(\p{L})\1{4,}/giu;
const PHRASE_RUN = /(\b[\p{L}\p{N}][\p{L}\p{N} ]{1,24}?)(?:[\s,.!?]+\1){3,}/giu;
const SINGLE_LETTER_RUN = /(?<![\p{L}\p{N}])(\p{L})(?:[\s,.!?]+\1(?![\p{L}\p{N}])){3,}/giu;

export function isBlank(text) {
  return !text || !/[\p{L}\p{N}]/u.test(text);
}

function normalize(text) {
  return text.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").replace(/\s+/g, " ").trim();
}

export function cleanCaption(text) {
  if (!text) return "";
  let cleaned = text.trim().replace(BRACKETED, " ").replace(MUSIC_MARKS, " ").replace(/\s+/g, " ").trim();
  cleaned = cleaned.replace(LETTER_RUN, (run) => run.slice(0, 3)).replace(SINGLE_LETTER_RUN, "$1").replace(PHRASE_RUN, "$1").trim();
  if (isBlank(cleaned)) return "";
  if (STANDALONE_HALLUCINATIONS.includes(normalize(cleaned))) return "";
  if (cleaned.length < CREDIT_MAX_LENGTH && CREDIT_PATTERNS.some((re) => re.test(cleaned))) return "";
  return cleaned;
}
