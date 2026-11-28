import '@testing-library/jest-dom'

// jsdom neimplementuje matchMedia. Aplikace ho používá pro responzivní
// výchozí stavy (sbalené hero na mobilu), takže bez téhle náhrady by testy
// padaly na chybějícím API prohlížeče, ne na chybě v kódu.
// Výchozí odpověď je "neshoduje se", takže testy běží v desktopové větvi.
if (!window.matchMedia) {
  window.matchMedia = (query: string): MediaQueryList =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// RUN 12B: the AI ledger and AI output persistence accept only the server (AI_SERVER_SECRET / STT_SERVER_SECRET). Unit tests run the
// gateway as that server; the "no secret = closed" case is asserted explicitly in aiGateway.test.ts.
process.env.AI_SERVER_SECRET ??= 'unit-test-ai-server-secret-0123456789abcdef';
