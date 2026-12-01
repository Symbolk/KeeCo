# Using the Projects plugin

## Create a project

A project organizes ongoing work, and each project has its own materials, file tree and conversation history. Set its name and description when you create it, and add materials to it later. In the desktop app you can link a local folder to a project to browse and use its files from the project, and you can change or remove the link later. A project you no longer use can be archived so that it leaves the project list, and restored later.

## Use a project in a conversation

In a project conversation, ask the agent to find and read project files, review the project's materials, add or remove them, or search the project's other conversations. The agent reads only the materials the current task may use, at the version recorded when they were added; when a material has since been revised or deleted, it says so instead of silently switching to newer content.

## Check version status

When the project workspace is a Git repository, ask the agent to check Git status, file diffs and commit history, to review the staging area, the staged commit preview, local branches, conflicts and an ongoing operation, or open the project's Source control view to see the changes. These are reads and do not change the working files.

## Commit and other version operations

Committing code, staging or unstaging, creating or switching branches, marking a conflicted file as resolved, and continuing or aborting a Git operation in progress, such as a merge or a rebase, are version operations, and each needs your approval. Staging, committing staged content, switching branches, resolving conflicts and continuing or aborting an operation start from a review of the current state and carry the revision of that review, so they are not applied once that state has changed. Staging and committing touch only the listed files, and switching a branch updates the working files accordingly. None of these operations pushes or changes the Git identity configuration.

## Run project programs

On the desktop app, ask the agent to run the project's programs or commands.

## Grants

Viewing projects, reading project files, editing project files, creating and managing projects, running project programs and version operations are authorized separately. Creating and managing projects, running project programs and version operations are available on the desktop app only.
