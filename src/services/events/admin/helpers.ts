export type ServiceResult<T extends object = object> =
  | ({ ok: true } & T)
  | {
      ok: false;
      error: string;
      status?: number;
      fieldErrors?: Record<string, string>;
      conflictCampaignSlug?: string;
      conflictCampaignTitle?: string;
    };

