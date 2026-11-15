/** KeeCo semantic tool categories shared by host views. */
import {
  Wrench,
  FileOutput,
  FileText,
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
        document: FileText,
        export: FileOutput,
        discovery: Search,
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
