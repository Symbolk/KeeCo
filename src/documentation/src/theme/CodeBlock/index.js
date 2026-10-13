import React, { useEffect, useState } from 'react';
import OriginalCodeBlock from '@theme-original/CodeBlock';

const PLATFORM_ORIGIN_TOKEN = '{{PLATFORM_ORIGIN}}';

export default function CodeBlock(props) {
  const [platformOrigin, setPlatformOrigin] = useState('');

  useEffect(() => {
    setPlatformOrigin(window.location.origin);
  }, []);

  const children =
    platformOrigin && typeof props.children === 'string'
      ? props.children.split(PLATFORM_ORIGIN_TOKEN).join(platformOrigin)
      : props.children;

  return <OriginalCodeBlock {...props}>{children}</OriginalCodeBlock>;
}
