import { Body, Container, Head, Heading, Html, Preview, Text } from '@react-email/components';
import type { TemplateEntry } from './registry';

type Props = { employeeName?: string; updatedAt?: string; lowItems?: { name: string; level: string }[] };
const ALL_GOOD = 'All Items Marked Above 1/4 and Nothing is OUT.';

function CaddyUpdateEmail({ employeeName = 'Employee', updatedAt = '', lowItems = [] }: Props) {
  return <Html lang="en"><Head /><Preview>{`${employeeName} updated their Caddy Supplies`}</Preview>
    <Body style={{ backgroundColor: '#ffffff', fontFamily: 'Arial, sans-serif' }}><Container style={{ padding: '28px', maxWidth: '600px' }}>
      <Text>Wash Rinse Repeat Cleaning · WRRCS</Text><Heading>Caddy Supplies updated</Heading>
      <Text>{employeeName} updated their Caddy Supplies{updatedAt ? ` on ${updatedAt}` : ''}.</Text>
      {lowItems.length === 0
        ? <Text style={{ fontWeight: 'bold' }}>{ALL_GOOD}</Text>
        : <>
            <Text style={{ fontWeight: 'bold' }}>Items marked 1/4 or OUT:</Text>
            {lowItems.map((i, n) => <Text key={n} style={{ margin: '4px 0', color: i.level === 'OUT' ? '#b91c1c' : '#92400e' }}>• {i.name} — {i.level}</Text>)}
          </>}
    </Container></Body></Html>;
}

export const template = {
  component: CaddyUpdateEmail,
  subject: (d) => `Caddy Supplies update — ${d.employeeName || 'Employee'}`,
  displayName: 'Caddy Supplies update',
  to: 'info@washrinserepeatcleaning.com',
  previewData: { employeeName: 'Test Cleaner', updatedAt: 'Dec 3, 10:30 AM', lowItems: [{ name: 'Windex', level: 'OUT' }, { name: 'Gloves', level: '1/4' }] },
} satisfies TemplateEntry;
