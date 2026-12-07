/** The forecast tools' slice of a fake host: the preview it answers (ah-i9yiz). */

import type { OrdersPreviewResponse } from "@atlantis/core-client";

export interface ForecastFakeOptions {
  readonly preview?: OrdersPreviewResponse;
}

export function forecastFake(options: ForecastFakeOptions) {
  const host = {
    preview: async (): Promise<OrdersPreviewResponse> => options.preview ?? { regions: [] }
  };
  return { host, records: {} };
}
