import type { PluginDocumentationFile } from '@keeco/contracts';
import type { Root } from 'mdast';
import { markdownNodeText } from '@keeco/components/advanced/resourceDocument/ResourceDocument';

const developerHeading =
  /^(?:开发者(?:信息|说明|自述|指南|文档|笔记)?|开发说明|开发接口|内部(?:实现|结构|设计|接口|模块)(?:说明)?|实现(?:原理|细节|说明|机制)|技术架构|代码结构|源码(?:结构|说明)|接口契约|运行模块|插件清单|包内容|由 agent 完成内部流程|developer(?: information| notes| guide| documentation| self[- ]description)?|for developers|implementation(?: details| notes)?|internal (?:implementation|architecture|design|modules|apis?)|technical architecture|source code structure|package (?:contents|and instructions)|plugin manifest|api contracts?)$/iu;

export function pluginUsageFiles(files: PluginDocumentationFile[]) {
  return files.filter((file) => {
    const path = file.documentPath ?? file.path;
    return (
      /\.md$/i.test(path) &&
      !/(?:^|\/)(?:changelog|contributing|license|authors|developers?|development|architecture|implementation|manifest)\.md$/i.test(
        path
      ) &&
      !developerHeading.test(file.title.trim())
    );
  });
}

/** Keep usage, setup and troubleshooting in a mixed guide, including sibling sections. */
export function omitPluginImplementationSections() {
  return (tree: Root) => {
    let omittedDepth = 0;
    tree.children = tree.children.filter((node) => {
      if (node.type === 'heading' && (!omittedDepth || node.depth <= omittedDepth))
        omittedDepth = developerHeading.test(
          markdownNodeText(node)
            .trim()
            .replace(/[：:]$/, '')
        )
          ? node.depth
          : 0;
      return !omittedDepth;
    });
  };
}
