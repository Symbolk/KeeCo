/** KeeCo semantic tool categories shared by host views. */
import {
  Wrench,
  Brain,
  Search,
  Globe,
  BookOpen,
  Pencil,
  Terminal,
  MessageCircle,
  Users,
  Puzzle,
  Sparkles
} from 'lucide-react';
export function toolIcon(category: string): typeof Wrench {
  return (
    (
      {
        model: Sparkles,
        memory: Brain,
        search: Search,
        web: Globe,
        read: BookOpen,
        edit: Pencil,
        command: Terminal,
        question: MessageCircle,
        team: Users,
        plugin: Puzzle
      } as Record<string, typeof Wrench>
    )[category] ?? Wrench
  );
}
