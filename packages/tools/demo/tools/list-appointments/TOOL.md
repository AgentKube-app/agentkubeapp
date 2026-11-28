---
name: list-appointments
description: List a patient's appointments, past and upcoming, by patient name.
kind: sql
connection: DEMO_DATABASE_URL
args:
  name: { type: string, description: The patient's name or part of it }
---

```sql
select a.id, p.name as patient, to_char(a.at, 'YYYY-MM-DD"T"HH24:MI') as at, a.provider, a.reason, a.status
from demo_appointments a join demo_patients p on p.id = a.patient_id
where lower(p.name) like '%' || lower(:name) || '%'
order by a.at
```
