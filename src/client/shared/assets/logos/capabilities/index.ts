/** KeeCo functional artwork; protocol marks describe roles, not official branding. */
import calendar from './calendar.svg';
import agenda from './agenda.svg';
import files from './files.svg';
import documents from './documents.svg';
import data from './data.svg';
import contacts from './contacts.svg';
import directory from './directory.svg';
import computer from './computer.svg';
import http_service from './http-service.svg';
import meeting from './meeting.svg';
import photos from './photos.svg';
import projects from './projects.svg';
import sessions from './sessions.svg';
import sms from './sms.svg';
import notifications from './notifications.svg';
import whiteboard from './whiteboard.svg';
import todos from './todos.svg';
import skills from './skills.svg';
import plugin from './plugin.svg';
import mcp from './mcp.svg';
import application from './application.svg';
import acp from './acp.svg';
import a2a from './a2a.svg';
import a2ui from './a2ui.svg';
import agent from './agent.svg';
// https://www.figma.com/design/1vTa87nzT7a1nUJPffhqSR?node-id=270-433
import lingjiCommunity from './lingji-community.svg';
import linkeemem from './linkeemem.svg';
import appweave from './appweave.svg';
import klein from './klein.svg';
import knowledgeSubscription from './knowledge-subscription.svg';
import commandAsk from './command-ask.svg';
import commandCompact from './command-compact.svg';
import commandExecute from './command-execute.svg';
import commandGoal from './command-goal.svg';
import commandPermission from './command-permission.svg';
import commandPlan from './command-plan.svg';
export const capabilityMarks: Record<string, string> = {
  'lingji-community': lingjiCommunity,
  memory: linkeemem,
  appweave,
  klein,
  'knowledge-subscription': knowledgeSubscription,
  '/ask': commandAsk,
  '/compact': commandCompact,
  '/execute': commandExecute,
  '/goal': commandGoal,
  '/permission': commandPermission,
  '/plan': commandPlan,
  calendar: calendar,
  agenda: agenda,
  files: files,
  documents: documents,
  data: data,
  contacts: contacts,
  directory: directory,
  computer: computer,
  'http-service': http_service,
  meeting: meeting,
  photos: photos,
  projects: projects,
  sessions: sessions,
  sms: sms,
  notifications: notifications,
  whiteboard: whiteboard,
  todos: todos,
  skills: skills,
  plugin: plugin,
  mcp: mcp,
  application: application,
  acp: acp,
  a2a: a2a,
  a2ui: a2ui,
  agent: agent
};
