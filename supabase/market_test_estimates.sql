-- Private beta only. Estimates are not charges and cannot change a wallet.
alter table public.market_test_runs
  add column if not exists input_rate_microrub bigint check (input_rate_microrub >= 0),
  add column if not exists output_rate_microrub bigint check (output_rate_microrub >= 0),
  add column if not exists estimated_retail_microrub bigint check (estimated_retail_microrub >= 0);
