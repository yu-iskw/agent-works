-- ADR 0009: the email of each IAP subject, written after aw-api verifies an assertion.
create table principals (
  sub text primary key,
  email text not null,
  updated_at timestamptz not null default now()
);
