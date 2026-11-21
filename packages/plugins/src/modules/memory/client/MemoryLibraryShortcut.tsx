import { Link } from 'react-router-dom';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { linkeeMemWorkspaceHref } from '../public';
import { useMemoryLibraries } from './useMemoryLibraries';

export function MemoryLibraryShortcut() {
  const { libraries } = useMemoryLibraries();
  if (!libraries.isSuccess || !libraries.data.connections.some((row) => row.canBrowse)) return null;
  return <Link to={linkeeMemWorkspaceHref()}>{interfaceCopy('LinkeeMem 记忆库')}</Link>;
}
