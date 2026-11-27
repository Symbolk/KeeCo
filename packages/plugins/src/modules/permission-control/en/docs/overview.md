# Using Permission control

## Authorization records

Every tool call made in a conversation leaves a record: which conversation, which tool, what permission it asked for, how it was handled and how it ended. Browse them by conversation.

## Default approval mode

New tasks use the approval mode you choose:

| Mode                   | Meaning                                                                                             |
| ---------------------- | --------------------------------------------------------------------------------------------------- |
| Always ask             | Ask before every tool use; steps inside the conversation run directly                               |
| Confirm before changes | Reads run directly; creating, changing, deleting or sending outward asks first                      |
| Automatic review       | Routine reads run directly; KeeCo assesses changes and outward actions, then allows, asks or blocks |
| Full access            | Run directly within what the task can already reach; system-required confirmations still ask        |

## Standing permission

Grant standing permission to tools you use often so you are not asked each time, and revoke it when you no longer need it.

## Boundaries

Every mode is still limited by resource grants and safety rules; an approval mode never widens what the task could reach in the first place.
