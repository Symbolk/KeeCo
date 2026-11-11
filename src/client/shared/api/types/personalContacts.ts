export interface PersonalContactFields {
  name: string;
  email: string;
  phone: string;
  notes: string;
}

export interface PersonalContact extends PersonalContactFields {
  id: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface PersonalContactPage {
  contacts: PersonalContact[];
  nextCursor?: string;
}
