import {
  Archive,
  BookOpen,
  Bot,
  Box,
  Camera,
  ChartColumn,
  Cloud,
  Database,
  Download,
  FileText,
  Film,
  GitBranch,
  Globe,
  HousePlug,
  Image,
  KeyRound,
  type LucideIcon,
  Mail,
  Music,
  Route,
  Rss,
  Shield,
} from "lucide-react";
import type { CtView } from "@/lib/api";
import { type CtIconName, ctIconName } from "@/lib/ct-icon";
import { cn } from "@/lib/utils";

const ICONS: Record<CtIconName, LucideIcon> = {
  archive: Archive,
  book: BookOpen,
  bot: Bot,
  box: Box,
  camera: Camera,
  chart: ChartColumn,
  cloud: Cloud,
  database: Database,
  download: Download,
  file: FileText,
  film: Film,
  git: GitBranch,
  globe: Globe,
  home: HousePlug,
  image: Image,
  key: KeyRound,
  mail: Mail,
  music: Music,
  route: Route,
  rss: Rss,
  shield: Shield,
};

/** Decoration next to the CT's name, so screen readers skip it. */
export function CtIcon({ ct, className }: { ct: CtView; className?: string }) {
  const Icon = ICONS[ctIconName(ct)];
  return <Icon aria-hidden className={cn("size-5 shrink-0", className)} />;
}
