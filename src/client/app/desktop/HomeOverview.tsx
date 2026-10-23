import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@keeco/components/basic/Controls';

export function HomeOverview({
  composer,
  nativeAgentName,
  onStartIdea,
  onChooseFiles,
  draft = '',
  attachmentNames = []
}: {
  composer: ReactNode;
  nativeAgentName?: string;
  draft?: string;
  attachmentNames?: string[];
  onStartIdea: () => void;
  onChooseFiles: () => void;
}) {
  useInterfaceLanguage();
  return (
    <section className="workspace-home" aria-label={interfaceCopy('首页')}>
      <div className="workspace-home-content">
        <div className="workspace-home-scroll">
          <section className="home-start" aria-labelledby="home-start-title">
            <div className="home-start-intro">
              <h1 id="home-start-title">{nativeAgentName || interfaceCopy('从一个想法开始')}</h1>
              {!nativeAgentName && (
                <p>{interfaceCopy('写下想法，带上资料，也可以留一点时间给自己。')}</p>
              )}
            </div>
            {!nativeAgentName && (
              <div className="home-start-options">
                <Button
                  className="home-entry home-entry-idea"
                  aria-label={interfaceCopy('理清一个想法')}
                  onClick={onStartIdea}
                >
                  <HomeEntryArtwork kind="idea" />
                  <span className="home-entry-copy">
                    <strong>{interfaceCopy('理清一个想法')}</strong>
                    <span>
                      {draft.trim()
                        ? interfaceCopy('接着写，把想法慢慢展开。')
                        : interfaceCopy('从一句话，找到下一步。')}
                    </span>
                  </span>
                </Button>
                <Button
                  className="home-entry home-entry-file"
                  aria-label={interfaceCopy('读懂一份资料，选择文件')}
                  onClick={onChooseFiles}
                >
                  <HomeEntryArtwork kind="file" />
                  <span className="home-entry-copy">
                    <strong>{interfaceCopy('读懂一份资料')}</strong>
                    <span>
                      {attachmentNames.length
                        ? interfaceCopy('已选 {{v0}} 份资料，可以继续添加。', {
                            v0: attachmentNames.length
                          })
                        : interfaceCopy('带上文档，聊聊你关心的。')}
                    </span>
                  </span>
                </Button>
                <Link
                  className="home-entry home-entry-heart"
                  aria-label={interfaceCopy('也可以，只是聊聊：去交心')}
                  to="/session/heart-to-heart"
                >
                  <HomeEntryArtwork kind="heart" />
                  <span className="home-entry-copy">
                    <strong>{interfaceCopy('也可以，只是聊聊')}</strong>
                    <span>{interfaceCopy('放下任务，留一点时间给自己。')}</span>
                  </span>
                </Link>
              </div>
            )}
          </section>
        </div>
        <div className="workspace-home-composer">{composer}</div>
      </div>
    </section>
  );
}

/** Decorative entry illustrations, independent of history and never presented as user data. */
function HomeEntryArtwork({ kind }: { kind: 'idea' | 'file' | 'heart' }) {
  useInterfaceLanguage();
  return (
    <span className="home-entry-art" aria-hidden="true">
      <svg viewBox="0 0 240 136" fill="none" focusable="false">
        {kind === 'idea' ? (
          <>
            <ellipse cx="122" cy="115" rx="62" ry="5" className="home-art-shadow" />
            <g className="home-art-object" transform="rotate(-8 113 68)">
              <rect x="73" y="22" width="82" height="94" rx="7" className="home-art-paper" />
              <path d="M88 24v90" className="home-art-rule" />
              <path d="M99 47h36M99 60h28M99 73h33M99 86h17" className="home-art-lines" />
              <path d="m120 91 5 5 12-14" className="home-art-ink" />
            </g>
            <g transform="rotate(29 161 66)" className="home-art-object">
              <rect x="157" y="28" width="9" height="66" rx="4" className="home-art-solid" />
              <path d="m157 90 4.5 14 4.5-14" className="home-art-pencil" />
              <path d="M160 39v39" className="home-art-glint" />
            </g>
          </>
        ) : kind === 'file' ? (
          <>
            <ellipse cx="122" cy="115" rx="63" ry="5" className="home-art-shadow" />
            <g className="home-art-object" transform="rotate(10 126 70)">
              <rect x="94" y="25" width="72" height="87" rx="6" className="home-art-back" />
            </g>
            <g className="home-art-object" transform="rotate(-7 111 65)">
              <path
                d="M80 20h46l20 20v64a6 6 0 0 1-6 6H80a6 6 0 0 1-6-6V26a6 6 0 0 1 6-6Z"
                className="home-art-paper"
              />
              <path d="M126 20v14a6 6 0 0 0 6 6h14" className="home-art-fold" />
              <rect x="87" y="49" width="25" height="6" rx="2" className="home-art-solid" />
              <path d="M87 67h45M87 78h36M87 89h28" className="home-art-lines" />
              <path d="M86 77h38" className="home-art-highlight" />
            </g>
          </>
        ) : (
          <>
            <ellipse cx="122" cy="113" rx="63" ry="5" className="home-art-shadow" />
            <g className="home-art-object">
              <path
                d="M139 52h26a17 17 0 0 1 17 17v16a17 17 0 0 1-17 17h-5l-13 9v-9h-8a17 17 0 0 1-17-17V69a17 17 0 0 1 17-17Z"
                className="home-art-back"
              />
              <path
                d="M80 26h52a20 20 0 0 1 20 20v24a20 20 0 0 1-20 20h-27l-18 13V90h-7a20 20 0 0 1-20-20V46a20 20 0 0 1 20-20Z"
                className="home-art-paper"
              />
              <path
                d="M106 69s-15-9-15-18a8 8 0 0 1 15-4 8 8 0 0 1 15 4c0 9-15 18-15 18Z"
                className="home-art-heart"
              />
              <path d="M143 81h1m9 0h1m9 0h1" className="home-art-dots" />
            </g>
          </>
        )}
      </svg>
    </span>
  );
}
