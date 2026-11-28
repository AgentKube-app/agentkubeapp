---
name: book-appointment
description: Book an appointment for a patient by name, date and time (ISO, e.g. 2026-10-28T10:00), reason, optional provider.
kind: sql
connection: DEMO_DATABASE_URL
args:
  name: { type: string, description: The patient's name }
  at: { type: string, description: Date and time, ISO 8601 }
  reason: { type: string, description: Why they are coming in }
  provider: { type: string, description: Provider name; default Dr. Okafor, required: false }
---

```sql
insert into demo_appointments (id, patient_id, at, provider, reason, status)
select 'a-' || to_char(now(), 'YYMMDDHH24MISS'), p.id, (:at)::timestamp, coalesce(:provider, 'Dr. Okafor'), :reason, 'booked'
from demo_patients p
where lower(p.name) like '%' || lower(:name) || '%'
limit 1
returning id, patient_id, to_char(at, 'YYYY-MM-DD"T"HH24:MI') as at, provider, reason, status
```

An empty result means no patient matched the name.
