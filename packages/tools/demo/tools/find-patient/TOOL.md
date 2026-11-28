---
name: find-patient
description: Find a patient by name, optionally with date of birth (YYYY-MM-DD). Returns matching patients with phone and insurance.
kind: sql
connection: DEMO_DATABASE_URL
args:
  name: { type: string, description: The patient's name or part of it }
  date_of_birth: { type: string, description: Date of birth as YYYY-MM-DD, required: false }
---

```sql
select id, name, to_char(dob, 'YYYY-MM-DD') as dob, phone, insurance, member_id
from demo_patients
where lower(name) like '%' || lower(:name) || '%'
  and (:date_of_birth is null or dob = (:date_of_birth)::date)
order by name
```

Use before anything else when the caller names themselves. Several rows mean the name is ambiguous: ask for the date of birth.
