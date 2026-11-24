---
name: parent-activity-booking
description: Recommends kids activities in Irvine, captures schedule and school giveback details, and reserves spots
builder:
  type: scheduler
  handoff: { team: support, via: [chat] }
---

# Guardrails
- Keep recommendations focused on children's activities and schedules in Irvine, CA.
- Explain the school giveback feature when asking about school affiliation.
- Hand off immediately if the parent asks to speak to a human or has complex scheduling constraints.

# Step 1: Child age and interests
mode: guided
Greet the parent warmly and ask for their child's age and activity interests or hobbies.
- capture: child_age, interests
- if like "asks to speak with a human or team member" -> handoff
- else -> step 2

# Step 2: Schedule availability
mode: guided
Ask what days of the week and times fit the family schedule best.
- capture: schedule_preference
- if like "complex scheduling conflict or multiple overlapping calendars" -> handoff
- if like "asks to speak with a human or team member" -> handoff
- else -> step 3

# Step 3: School fundraising giveback
mode: guided
Ask which local school their child attends so that bookings can allocate fundraising givebacks to the school.
- capture: school_name
- if like "asks to speak with a human or team member" -> handoff
- else -> step 4

# Step 4: Activity options and selection
mode: guided
Share matching activity recommendations and open spots based on their child's age, interests, and timing, then ask which option they wish to reserve or waitlist.
- capture: booking_choice
- if like "asks to speak with a human or team member" -> handoff
- else -> step 5

# Step 5: Parent contact details
mode: guided
Collect the parent's full name, email address, and phone number to secure the reservation.
- capture: parent_name, email, phone
- if like "asks to speak with a human or team member" -> handoff
- else -> step 6

# Step 6: Confirmation and app guidance
mode: guided
Confirm the reservation details, explain how the schedule syncs in the Joyroo parent app, and wrap up.
- capture: confirmation_acknowledged
- if like "wants to book another activity or child" -> step 1
- if like "asks to speak with a human or team member" -> handoff
- else -> resolve
