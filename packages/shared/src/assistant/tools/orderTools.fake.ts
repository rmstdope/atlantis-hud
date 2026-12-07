/** The order tools' slice of a fake host: a banner, and writes recorded in `written` (ah-i9yiz). */

import type { FakeTurnState } from "./toolKit.fake";

export function orderFake(state: FakeTurnState) {
  const written: string[] = [];
  const host = {
    bannerFor: (regionId: string) => (regionId === "1,1,1" ? ";*** plain (1,1) in Coast ***" : null),
    writeOrders: (update: (document: string) => string) => {
      if (state.current !== null) {
        const document = update(state.current.ordersDocument);
        written.push(document);
        state.current = { ...state.current, ordersDocument: document };
      }
    }
  };
  return { host, records: { written } };
}
