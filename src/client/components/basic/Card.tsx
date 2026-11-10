import { Card as AntCard, theme, type CardProps as AntCardProps } from 'antd';

export interface CardProps extends Omit<AntCardProps, 'styles' | 'bodyStyle' | 'headStyle'> {
  bodySpacing?: 'none' | 'compact' | 'standard';
}

/** Host pages choose content density; shared tokens own the card's appearance. */
function SharedCard({ bodySpacing = 'standard', ...props }: CardProps) {
  const { token } = theme.useToken();
  return (
    <AntCard
      {...props}
      styles={{
        body: {
          padding:
            bodySpacing === 'none' ? 0 : bodySpacing === 'compact' ? token.padding : undefined
        }
      }}
    />
  );
}

export const Card = Object.assign(SharedCard, { Grid: AntCard.Grid, Meta: AntCard.Meta });
