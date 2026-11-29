import test from "node:test";
import assert from "node:assert/strict";
import { cleanCaption, isBlank } from "../src/background/caption-filter.js";

test("well-known hallucinations are blocked when they are the whole caption", () => {
  for (const text of [
    "Thank you.",
    "Thanks!",
    "thank you for watching",
    "Thanks for watching!",
    "Thank you so much for watching.",
    "Bye.",
    "Bye bye!",
    "you",
    "The end",
    "Subscribe to our channel.",
    "To be continued...",
    "See you next time!",
    "Спасибо за просмотр!",
    "Продолжение следует...",
    "Пока.",
    "Vielen Dank.",
    "Vielen Dank fürs Zuschauen!",
    "Tschüss!",
    "Bis zum nächsten Mal.",
    "¡Gracias!",
    "Gracias por ver el video.",
    "Grazie a tutti.",
    "Obrigado.",
    "Music",
    "[Music]",
    "(applause)"
  ]) {
    assert.equal(cleanCaption(text), "", `should be blocked: ${text}`);
  }
});

test("the same words inside a longer sentence are kept", () => {
  for (const text of [
    "Thank you, Dima, for the five hundred rubles.",
    "Thanks for watching the whole tournament with me, that was fun.",
    "I said bye to him and left.",
    "Okay, see you next time on Thursday at eight.",
    "And you know what, I think you are right.",
    "The end of the round is close.",
    "Subscribe to our channel if you want more Dota.",
    "This music is too loud, give me a second.",
    "Спасибо за просмотр вчерашнего стрима, было круто.",
    "Vielen Dank an alle, die heute dabei waren.",
    "Die Untertitel sind heute leider etwas verzögert.",
    "Gracias a todos por venir hoy al directo.",
    "Grazie mille per la donazione, Marco.",
    "Obrigado pela ajuda, pessoal."
  ]) {
    assert.equal(cleanCaption(text), text, `should be kept: ${text}`);
  }
});

test("subtitle credits are blocked", () => {
  for (const text of [
    "Subtitles by the Amara.org community",
    "Субтитры сделал DimaTorzok",
    "Редактор субтитров А.Семкин Корректор А.Егорова",
    "Translation by John Smith",
    "Untertitel der Amara.org-Community",
    "Untertitel im Auftrag des ZDF für funk, 2017",
    "Untertitel von Stephanie Geiges",
    "Subtítulos realizados por la comunidad de Amara.org",
    "Sottotitoli e revisione a cura di QTSS",
    "Legendas pela comunidade Amara.org"
  ]) {
    assert.equal(cleanCaption(text), "", `should be blocked: ${text}`);
  }
});

test("stuck repetition is collapsed, ordinary repetition is not", () => {
  assert.equal(cleanCaption("Пришел разочек маленький. Ооооооооооооооо"), "Пришел разочек маленький. Ооо");
  assert.equal(cleanCaption("I came. I came. I came. I came. I came."), "I came.");
  assert.equal(cleanCaption("Да, да, да, мы как раз об этом говорили."), "Да, да, да, мы как раз об этом говорили.");
  assert.equal(cleanCaption("There were 100000 people."), "There were 100000 people.");
  assert.equal(cleanCaption("Ну а, а, а, а, а, а, а, а, а, а, а, а,"), "Ну а,");
  assert.equal(cleanCaption("Я и ты, и он, и она."), "Я и ты, и он, и она.");
});

test("sound descriptions and music marks are removed from real captions", () => {
  assert.equal(cleanCaption("[Music] Okay, let's start. ♪"), "Okay, let's start.");
});

test("isBlank spots output with no words in it", () => {
  assert.equal(isBlank(""), true);
  assert.equal(isBlank("... !!! ---"), true);
  assert.equal(isBlank("Да."), false);
  assert.equal(isBlank("42"), false);
});
