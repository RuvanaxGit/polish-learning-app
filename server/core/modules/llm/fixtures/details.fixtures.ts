// GENERATED from local evaluation reports (eval-results/, git-ignored) on
// 2026-11-20 and reviewed (DECISIONS D-42, details smoke review). Fake-provider
// fixtures: model-facing outputs that the fake provider (step 3.5) returns
// instead of calling OpenAI. Details v2: gpt-6.1-terra, smoke 2026-11-18 (prompt draft.1; the draft.2 schema is identical).
// Do not edit by hand; regenerate or add new reviewed outputs. Validated
// against the current prompts by fixtures.test.ts.
//
// Reconstructed in the model-facing shape from the validated (refined) values: text is already cleaned, reflexive forms are already without "się", and the verb infinitive (derived from the lemma) is omitted.
import type { DetailsAdjectiveModelOutput, DetailsNounModelOutput, DetailsV2PromptInput, DetailsVerbModelOutput } from '../prompts/details.v2';
import type { LlmFixture } from './types';

export type DetailsFixture
  = | (LlmFixture<DetailsV2PromptInput, DetailsNounModelOutput> & Readonly<{ variant: 'noun' }>)
    | (LlmFixture<DetailsV2PromptInput, DetailsAdjectiveModelOutput> & Readonly<{ variant: 'adjective' }>)
    | (LlmFixture<DetailsV2PromptInput, DetailsVerbModelOutput> & Readonly<{ variant: 'verb' }>);

export const detailsFixtures: readonly DetailsFixture[] = [
  {
    id: 'zamek',
    variant: 'noun',
    model: 'gpt-6.1-terra',
    recordedPromptVersion: 'details-2-noun-draft.1',
    recordedAt: '2026-11-18',
    source: 'eval-results/2026-11-18T00-32-21.895Z-details (details-000-details-zamek)',
    input: {
      lemma: 'zamek',
      pos: 'noun',
      discriminator: 'm3',
      language: 'ru',
    },
    output: {
      meanings: [
        {
          translation: 'замок, крепость',
          examples: [
            {
              pl: 'Zwiedzamy stary zamek.',
              translation: 'Мы осматриваем старый замок.',
            },
            {
              pl: 'Zamek stoi na wzgórzu.',
              translation: 'Замок стоит на холме.',
            },
          ],
          explanation: null,
          register: 'neutral',
        },
        {
          translation: 'замок, запорное устройство',
          examples: [
            {
              pl: 'Klucz nie pasuje do zamka.',
              translation: 'Ключ не подходит к замку.',
            },
            {
              pl: 'Muszę wymienić zamek w drzwiach.',
              translation: 'Мне нужно заменить замок в двери.',
            },
          ],
          explanation: null,
          register: 'neutral',
        },
        {
          translation: 'молния, застёжка',
          examples: [
            {
              pl: 'Zamek w kurtce się zepsuł.',
              translation: 'Молния на куртке сломалась.',
            },
            {
              pl: 'Zapnij zamek w plecaku.',
              translation: 'Застегни молнию на рюкзаке.',
            },
          ],
          explanation: null,
          register: 'neutral',
        },
      ],
      pluralAgreement: null,
      sg: {
        nom: 'zamek',
        gen: 'zamku',
        dat: 'zamkowi',
        acc: 'zamek',
        inst: 'zamkiem',
        loc: 'zamku',
        voc: 'zamku',
      },
      pl: {
        nom: 'zamki',
        gen: 'zamków',
        dat: 'zamkom',
        acc: 'zamki',
        inst: 'zamkami',
        loc: 'zamkach',
        voc: 'zamki',
      },
      notes: null,
    },
  },
  {
    id: 'iść',
    variant: 'verb',
    model: 'gpt-6.1-terra',
    recordedPromptVersion: 'details-2-verb-draft.1',
    recordedAt: '2026-11-18',
    source: 'eval-results/2026-11-18T00-32-21.895Z-details (details-003-details-iść)',
    input: {
      lemma: 'iść',
      pos: 'verb',
      discriminator: 'impf',
      language: 'ru',
    },
    output: {
      meanings: [
        {
          translation: 'идти, ходить пешком',
          examples: [
            {
              pl: 'Idę do domu.',
              translation: 'Я иду домой.',
            },
            {
              pl: 'Dzieci idą do szkoły.',
              translation: 'Дети идут в школу.',
            },
          ],
          explanation: null,
          register: 'neutral',
        },
        {
          translation: 'вести, проходить',
          examples: [
            {
              pl: 'Ta droga idzie przez las.',
              translation: 'Эта дорога проходит через лес.',
            },
            {
              pl: 'Szlak idzie wzdłuż rzeki.',
              translation: 'Тропа идёт вдоль реки.',
            },
          ],
          explanation: 'О направлении дороги, тропы или маршрута.',
          register: 'neutral',
        },
        {
          translation: 'идти, продвигаться',
          examples: [
            {
              pl: 'Praca idzie dobrze.',
              translation: 'Работа идёт хорошо.',
            },
            {
              pl: 'Nauka idzie mi powoli.',
              translation: 'Учёба продвигается у меня медленно.',
            },
          ],
          explanation: 'О ходе работы или другого процесса.',
          register: 'neutral',
        },
        {
          translation: 'идти, показываться',
          examples: [
            {
              pl: 'W telewizji idzie film.',
              translation: 'По телевизору идёт фильм.',
            },
            {
              pl: 'W kinie idzie nowa komedia.',
              translation: 'В кино идёт новая комедия.',
            },
          ],
          explanation: 'О фильме или передаче.',
          register: 'colloquial',
        },
      ],
      nonPast: {
        sg1: 'idę',
        sg2: 'idziesz',
        sg3: 'idzie',
        pl1: 'idziemy',
        pl2: 'idziecie',
        pl3: 'idą',
      },
      past: {
        sg1m: 'szedłem',
        sg1f: 'szłam',
        sg2m: 'szedłeś',
        sg2f: 'szłaś',
        sg3m: 'szedł',
        sg3f: 'szła',
        sg3n: 'szło',
        pl1vir: 'szliśmy',
        pl1nonvir: 'szłyśmy',
        pl2vir: 'szliście',
        pl2nonvir: 'szłyście',
        pl3vir: 'szli',
        pl3nonvir: 'szły',
      },
      imperative: {
        sg2: 'idź',
        pl1: 'idźmy',
        pl2: 'idźcie',
      },
      aspectPartner: 'pójść',
      notes: 'Прошедшее время образуется от основы szedł- / szł- / szli-.',
    },
  },
  {
    id: 'dobry',
    variant: 'adjective',
    model: 'gpt-6.1-terra',
    recordedPromptVersion: 'details-2-adjective-draft.1',
    recordedAt: '2026-11-18',
    source: 'eval-results/2026-11-18T00-32-21.895Z-details (details-004-details-dobry)',
    input: {
      lemma: 'dobry',
      pos: 'adj',
      discriminator: '',
      language: 'ru',
    },
    output: {
      meanings: [
        {
          translation: 'хороший, качественный',
          examples: [
            {
              pl: 'To jest dobry film.',
              translation: 'Это хороший фильм.',
            },
            {
              pl: 'Mam dobry pomysł.',
              translation: 'У меня хорошая идея.',
            },
          ],
          explanation: null,
          register: 'neutral',
        },
        {
          translation: 'добрый, отзывчивый',
          examples: [
            {
              pl: 'Ona jest dobrą osobą.',
              translation: 'Она добрый человек.',
            },
            {
              pl: 'Był dla mnie bardzo dobry.',
              translation: 'Он был очень добр ко мне.',
            },
          ],
          explanation: null,
          register: 'neutral',
        },
        {
          translation: 'вкусный',
          examples: [
            {
              pl: 'Ta zupa jest dobra.',
              translation: 'Этот суп вкусный.',
            },
            {
              pl: 'Upiekłaś bardzo dobre ciasto.',
              translation: 'Ты испекла очень вкусный пирог.',
            },
          ],
          explanation: null,
          register: 'neutral',
        },
        {
          translation: 'способный, умеющий',
          examples: [
            {
              pl: 'Jest dobry z matematyki.',
              translation: 'Он хорошо разбирается в математике.',
            },
            {
              pl: 'Ona jest dobra w szachach.',
              translation: 'Она хорошо играет в шахматы.',
            },
          ],
          explanation: 'О способностях в какой-либо области.',
          register: 'neutral',
        },
        {
          translation: 'годный, пригодный',
          examples: [
            {
              pl: 'To mleko jest jeszcze dobre.',
              translation: 'Это молоко ещё годное.',
            },
            {
              pl: 'Ten akumulator jest jeszcze dobry.',
              translation: 'Этот аккумулятор ещё исправен.',
            },
          ],
          explanation: null,
          register: 'neutral',
        },
      ],
      sgM: {
        nom: 'dobry',
        gen: 'dobrego',
        dat: 'dobremu',
        accAnim: 'dobrego',
        accInan: 'dobry',
        inst: 'dobrym',
        loc: 'dobrym',
        voc: 'dobry',
      },
      sgF: {
        nom: 'dobra',
        gen: 'dobrej',
        dat: 'dobrej',
        acc: 'dobrą',
        inst: 'dobrą',
        loc: 'dobrej',
        voc: 'dobra',
      },
      sgN: {
        nom: 'dobre',
        gen: 'dobrego',
        dat: 'dobremu',
        acc: 'dobre',
        inst: 'dobrym',
        loc: 'dobrym',
        voc: 'dobre',
      },
      plVir: {
        nom: 'dobrzy',
        gen: 'dobrych',
        dat: 'dobrym',
        acc: 'dobrych',
        inst: 'dobrymi',
        loc: 'dobrych',
        voc: 'dobrzy',
      },
      plNonvir: {
        nom: 'dobre',
        gen: 'dobrych',
        dat: 'dobrym',
        acc: 'dobre',
        inst: 'dobrymi',
        loc: 'dobrych',
        voc: 'dobre',
      },
      comparative: 'lepszy',
      superlative: 'najlepszy',
      notes: 'Степени сравнения образуются от другой основы.',
    },
  },
  {
    id: 'bać się',
    variant: 'verb',
    model: 'gpt-6.1-terra',
    recordedPromptVersion: 'details-2-verb-draft.1',
    recordedAt: '2026-11-18',
    source: 'eval-results/2026-11-18T00-32-21.895Z-details (details-007-details-bać się)',
    input: {
      lemma: 'bać się',
      pos: 'verb',
      discriminator: 'impf',
      language: 'ru',
    },
    output: {
      meanings: [
        {
          translation: 'бояться',
          examples: [
            {
              pl: 'Boję się ciemności.',
              translation: 'Я боюсь темноты.',
            },
            {
              pl: 'Ona boi się latać.',
              translation: 'Она боится летать.',
            },
          ],
          explanation: null,
          register: 'neutral',
        },
        {
          translation: 'опасаться, тревожиться',
          examples: [
            {
              pl: 'Boję się, że się spóźnimy.',
              translation: 'Боюсь, что мы опоздаем.',
            },
            {
              pl: 'Boję się o dzieci.',
              translation: 'Я тревожусь за детей.',
            },
          ],
          explanation: null,
          register: 'neutral',
        },
      ],
      nonPast: {
        sg1: 'boję',
        sg2: 'boisz',
        sg3: 'boi',
        pl1: 'boimy',
        pl2: 'boicie',
        pl3: 'boją',
      },
      past: {
        sg1m: 'bałem',
        sg1f: 'bałam',
        sg2m: 'bałeś',
        sg2f: 'bałaś',
        sg3m: 'bał',
        sg3f: 'bała',
        sg3n: 'bało',
        pl1vir: 'baliśmy',
        pl1nonvir: 'bałyśmy',
        pl2vir: 'baliście',
        pl2nonvir: 'bałyście',
        pl3vir: 'bali',
        pl3nonvir: 'bały',
      },
      imperative: {
        sg2: 'bój',
        pl1: 'bójmy',
        pl2: 'bójcie',
      },
      aspectPartner: null,
      notes: 'В значении «бояться кого-либо или чего-либо» глагол управляет родительным падежом.',
    },
  },
  {
    id: 'drzwi',
    variant: 'noun',
    model: 'gpt-6.1-terra',
    recordedPromptVersion: 'details-2-noun-draft.1',
    recordedAt: '2026-11-18',
    source: 'eval-results/2026-11-18T00-32-21.895Z-details (details-008-details-drzwi)',
    input: {
      lemma: 'drzwi',
      pos: 'noun',
      discriminator: 'pt',
      language: 'ru',
    },
    output: {
      meanings: [
        {
          translation: 'дверь, двери',
          examples: [
            {
              pl: 'Zamknij drzwi.',
              translation: 'Закрой дверь.',
            },
            {
              pl: 'Drzwi są otwarte.',
              translation: 'Дверь открыта.',
            },
          ],
          explanation: null,
          register: 'neutral',
        },
      ],
      pluralAgreement: 'nonvir',
      sg: {
        nom: null,
        gen: null,
        dat: null,
        acc: null,
        inst: null,
        loc: null,
        voc: null,
      },
      pl: {
        nom: 'drzwi',
        gen: 'drzwi',
        dat: 'drzwiom',
        acc: 'drzwi',
        inst: 'drzwiami',
        loc: 'drzwiach',
        voc: 'drzwi',
      },
      notes: 'Употребляется только во множественном числе.',
    },
  },
  {
    id: 'móc',
    variant: 'verb',
    model: 'gpt-6.1-terra',
    recordedPromptVersion: 'details-2-verb-draft.1',
    recordedAt: '2026-11-18',
    source: 'eval-results/2026-11-18T00-32-21.895Z-details (details-011-details-móc)',
    input: {
      lemma: 'móc',
      pos: 'verb',
      discriminator: 'impf',
      language: 'ru',
    },
    output: {
      meanings: [
        {
          translation: 'мочь, быть в состоянии',
          examples: [
            {
              pl: 'Mogę ci pomóc.',
              translation: 'Я могу тебе помочь.',
            },
            {
              pl: 'Nie mogę znaleźć kluczy.',
              translation: 'Я не могу найти ключи.',
            },
          ],
          explanation: 'Выражает способность или возможность что-либо сделать.',
          register: 'neutral',
        },
        {
          translation: 'можно, иметь разрешение',
          examples: [
            {
              pl: 'Czy mogę tu usiąść?',
              translation: 'Можно мне здесь сесть?',
            },
            {
              pl: 'Dzieci mogą bawić się w ogrodzie.',
              translation: 'Детям можно играть в саду.',
            },
          ],
          explanation: 'Выражает разрешение.',
          register: 'neutral',
        },
        {
          translation: 'может, возможно',
          examples: [
            {
              pl: 'Jutro może padać.',
              translation: 'Завтра, возможно, будет дождь.',
            },
            {
              pl: 'To może być prawda.',
              translation: 'Это может быть правдой.',
            },
          ],
          explanation: 'Выражает вероятность или предположение.',
          register: 'neutral',
        },
      ],
      nonPast: {
        sg1: 'mogę',
        sg2: 'możesz',
        sg3: 'może',
        pl1: 'możemy',
        pl2: 'możecie',
        pl3: 'mogą',
      },
      past: {
        sg1m: 'mogłem',
        sg1f: 'mogłam',
        sg2m: 'mogłeś',
        sg2f: 'mogłaś',
        sg3m: 'mógł',
        sg3f: 'mogła',
        sg3n: 'mogło',
        pl1vir: 'mogliśmy',
        pl1nonvir: 'mogłyśmy',
        pl2vir: 'mogliście',
        pl2nonvir: 'mogłyście',
        pl3vir: 'mogli',
        pl3nonvir: 'mogły',
      },
      imperative: {
        sg2: null,
        pl1: null,
        pl2: null,
      },
      aspectPartner: null,
      notes: 'Неправильный глагол; формы повелительного наклонения в современном языке практически не употребляются.',
    },
  },
];
