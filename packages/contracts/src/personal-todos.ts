import { z } from 'zod';

export const personalTodoCreateSchema = z.strictObject({
  title: z.string().trim().min(1).max(500),
  commandKey: z.string().min(1).max(200)
});
export const personalTodoUpdateSchema = z.strictObject({
  title: z.string().trim().min(1).max(500),
  completed: z.boolean(),
  expectedRevision: z.number().int().positive()
});
export interface PersonalTodo {
  id: string;
  title: string;
  completed: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
}
export interface PersonalTodoPage {
  todos: PersonalTodo[];
  nextCursor?: string;
}
