import { Body, Button, Container, Head, Heading, Html, Preview, Text } from '@react-email/components';
import type { TemplateEntry } from './registry';

type Props = { firstName?: string; language?: 'en' | 'uk'; lines?: string[]; url?: string };

function ScheduleChangeEmail({ firstName, language = 'en', lines = [], url = 'https://wrrcs.com/calendar' }: Props) {
  const uk = language === 'uk';
  const hello = uk ? `Вітаємо${firstName ? `, ${firstName}` : ''}!` : `Hi${firstName ? ` ${firstName}` : ''},`;
  const intro = lines.length
    ? (uk ? 'Ваш графік оновлено. Ці прибирання щойно опубліковано або змінено:' : 'Your schedule was updated. These cleanings were just published or changed:')
    : (uk ? 'Графік команди оновлено.' : 'The team schedule was updated.');
  return <Html lang={uk ? 'uk' : 'en'}><Head /><Preview>{uk ? 'ЗМІНА ГРАФІКА — перевірте свій графік' : 'SCHEDULE CHANGE — please check your schedule'}</Preview>
    <Body style={{ backgroundColor: '#ffffff', fontFamily: 'Arial, sans-serif' }}><Container style={{ padding: '28px', maxWidth: '600px' }}>
      <Text>Wash Rinse Repeat Cleaning · WRRCS</Text>
      <Heading style={{ letterSpacing: '0.5px' }}>{uk ? 'SCHEDULE CHANGE / ЗМІНА ГРАФІКА' : 'SCHEDULE CHANGE'}</Heading>
      <Text>{hello}</Text>
      <Text>{intro}</Text>
      {lines.map((l, n) => <Text key={n} style={{ margin: '4px 0', fontWeight: 'bold' }}>• {l}</Text>)}
      <Text>{uk ? 'Будь ласка, відкрийте застосунок і перевірте свій графік.' : 'Please open the app and check your schedule.'}</Text>
      <Button href={url} style={{ backgroundColor: '#0f766e', color: '#ffffff', padding: '12px 20px', borderRadius: '6px', fontWeight: 'bold' }}>{uk ? 'Відкрити графік' : 'Open my schedule'}</Button>
    </Container></Body></Html>;
}

export const template = {
  component: ScheduleChangeEmail,
  subject: (d) => (d['language'] === 'uk' ? 'SCHEDULE CHANGE / ЗМІНА ГРАФІКА' : 'SCHEDULE CHANGE'),
  displayName: 'Schedule change (team)',
  previewData: { firstName: 'Test', language: 'en', lines: ['Tue, Dec 29 · 12:30 PM – 2:30 PM · Sample Property'] },
} satisfies TemplateEntry;
