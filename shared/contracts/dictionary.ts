import { z } from 'zod';

// Polish grammar vocabulary shared by LLM prompt schemas, the dictionary module,
// and (later) the client. Category names mirror the NKJP/SGJP tagset with
// readable values (ARCHITECTURE.md section 7.3).
//
// DRAFT (Phase 3 step 3.1): finalized against the golden set in the live
// evaluation (step 3.2) before the prompts are frozen as v1.

/** Part of speech (часть речи). */
export const partsOfSpeech = [
  'noun', // noun (имя существительное)
  'verb', // verb (глагол)
  'adj', // adjective (имя прилагательное)
  'adv', // adverb (наречие)
  'pron', // pronoun (местоимение)
  'num', // numeral (имя числительное)
  'prep', // preposition (предлог)
  'conj', // conjunction (союз)
  'part', // particle (частица)
  'interj', // interjection (междометие)
  'phrase', // multi-word expression (устойчивое выражение, фразеологизм)
] as const;

/** Lexeme-level noun gender (род имени существительного). */
export const nounGenders = [
  'm1', // masculine personal (мужской личный род, мужсколичный)
  'm2', // masculine animate (мужской одушевлённый неличный род)
  'm3', // masculine inanimate (мужской неодушевлённый род)
  'f', // feminine (женский род)
  'n', // neuter (средний род)
  'pt', // plurale tantum, plural-only noun (существительное, имеющее только множественное число)
] as const;

/** Verb aspect (вид глагола). */
export const verbAspects = [
  'impf', // imperfective (несовершенный вид)
  'pf', // perfective (совершенный вид)
  'biasp', // biaspectual (двувидовой глагол)
] as const;

/**
 * Lexeme identity discriminator (различитель лексемы; ARCHITECTURE.md 7.3):
 * derived by code, never free text. Values reuse noun gender and verb aspect.
 */
export const discriminators = [
  '', // none: part of speech without gender or aspect (отсутствует)
  'm1', // masculine personal (мужской личный род)
  'm2', // masculine animate (мужской одушевлённый неличный род)
  'm3', // masculine inanimate (мужской неодушевлённый род)
  'f', // feminine (женский род)
  'n', // neuter (средний род)
  'pt', // plurale tantum (только множественное число)
  'impf', // imperfective (несовершенный вид)
  'pf', // perfective (совершенный вид)
  'biasp', // biaspectual (двувидовой глагол)
] as const;

/** Form-level gender (род словоформы). */
export const formGenders = [
  'm1', // masculine personal (мужской личный род)
  'm2', // masculine animate (мужской одушевлённый неличный род)
  'm3', // masculine inanimate (мужской неодушевлённый род)
  'f', // feminine (женский род)
  'n', // neuter (средний род)
  'nonvir', // non-virile plural, e.g. "poszły" (немужсколичный род во множественном числе)
] as const;

/** Grammatical case (падеж). */
export const grammaticalCases = [
  'nom', // nominative (именительный падеж)
  'gen', // genitive (родительный падеж)
  'dat', // dative (дательный падеж)
  'acc', // accusative (винительный падеж)
  'inst', // instrumental (творительный падеж)
  'loc', // locative (местный падеж; соответствует русскому предложному)
  'voc', // vocative (звательный падеж)
] as const;

/** Grammatical number (грамматическое число). */
export const grammaticalNumbers = [
  'sg', // singular (единственное число)
  'pl', // plural (множественное число)
] as const;

/** Grammatical person (грамматическое лицо). */
export const grammaticalPersons = [
  '1', // first person (первое лицо)
  '2', // second person (второе лицо)
  '3', // third person (третье лицо)
] as const;

/** Tense (время глагола). */
export const tenses = [
  'present', // present tense (настоящее время)
  'past', // past tense (прошедшее время)
  'future', // future tense (будущее время)
] as const;

/** Grammatical mood (наклонение). */
export const moods = [
  'indicative', // indicative mood (изъявительное наклонение)
  'imperative', // imperative mood (повелительное наклонение)
  'conditional', // conditional mood (условное, сослагательное наклонение)
] as const;

/** Degree of comparison (степень сравнения). */
export const degrees = [
  'pos', // positive degree (положительная степень)
  'com', // comparative degree (сравнительная степень)
  'sup', // superlative degree (превосходная степень)
] as const;

/**
 * Verb form (форма глагола). Non-finite verb forms map to the verb lemma
 * (participles, gerund, impersonal).
 */
export const verbForms = [
  'finite', // finite (personal) form (личная форма глагола)
  'infinitive', // infinitive (инфинитив, неопределённая форма)
  'pact', // active adjectival participle, -ący (действительное причастие)
  'ppas', // passive adjectival participle, -ny/-ty (страдательное причастие)
  'pcon', // contemporary adverbial participle, -ąc (деепричастие одновременности, несовершенного вида)
  'pant', // anterior adverbial participle, -wszy (деепричастие предшествования, совершенного вида)
  'ger', // gerund, verbal noun (отглагольное существительное)
  'impersonal', // impersonal past form, -no/-to (безличная форма на -no/-to)
] as const;

/** Model confidence level (уровень уверенности модели). */
export const confidenceLevels = [
  'high', // high (высокая)
  'medium', // medium (средняя)
  'low', // low (низкая)
] as const;

/** Stylistic register (стилистический регистр). */
export const registers = [
  'formal', // formal (официальный, книжный)
  'neutral', // neutral (нейтральный)
  'colloquial', // colloquial (разговорный)
  'vulgar', // vulgar (вульгарный, грубый)
] as const;

/** Part of speech (часть речи). */
export type PartOfSpeech = typeof partsOfSpeech[number];
/** Lexeme-level noun gender (род имени существительного). */
export type NounGender = typeof nounGenders[number];
/** Verb aspect (вид глагола). */
export type VerbAspect = typeof verbAspects[number];
/** Lexeme identity discriminator (различитель лексемы). */
export type Discriminator = typeof discriminators[number];
/** Form-level gender (род словоформы). */
export type FormGender = typeof formGenders[number];
/** Grammatical case (падеж). */
export type GrammaticalCase = typeof grammaticalCases[number];
/** Grammatical number (грамматическое число). */
export type GrammaticalNumber = typeof grammaticalNumbers[number];
/** Model confidence level (уровень уверенности модели). */
export type Confidence = typeof confidenceLevels[number];
/** Stylistic register (стилистический регистр). */
export type Register = typeof registers[number];

/** Fixed category order; also the order used by the tag key (shared/dictionary/tags.ts). */
export const tagCategories = ['verbForm', 'case', 'number', 'gender', 'person', 'tense', 'mood', 'degree'] as const;
export type TagCategory = typeof tagCategories[number];

// Every property is required and nullable: OpenAI Structured Outputs require all
// properties to be present (ARCHITECTURE.md 9.5).
export const grammaticalTagsSchema = z.object({
  verbForm: z.enum(verbForms).nullable(),
  case: z.enum(grammaticalCases).nullable(),
  number: z.enum(grammaticalNumbers).nullable(),
  gender: z.enum(formGenders).nullable(),
  person: z.enum(grammaticalPersons).nullable(),
  tense: z.enum(tenses).nullable(),
  mood: z.enum(moods).nullable(),
  degree: z.enum(degrees).nullable(),
});

export type GrammaticalTags = z.infer<typeof grammaticalTagsSchema>;
