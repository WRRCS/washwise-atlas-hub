import { Body, Container, Head, Hr, Html, Img, Link, Preview, Section, Text } from '@react-email/components';
import type { TemplateEntry } from './registry';

// Every value below comes from the business's own saved settings and the customer's own submission.
// React escapes all of it; nothing customer-entered is ever inserted as markup.
type Props = {
  businessName?: string | null; logoUrl?: string | null; accent?: string | null; signOff?: string | null;
  businessPhone?: string | null; businessWebsite?: string | null;
  name?: string | null; email?: string | null; phone?: string | null; city?: string | null; service?: string | null;
  frequency?: string | null; propertySize?: string | null; requestedDate?: string | null; notes?: string | null;
};

const clean = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const wrap = { wordBreak: 'break-word' as const, overflowWrap: 'anywhere' as const };
const text = { fontSize: '16px', lineHeight: '24px', color: '#1f2933', margin: '0 0 16px', ...wrap };

function EstimateAcknowledgmentEmail(props: Props) {
  const business = clean(props.businessName) || 'our team';
  const accent = /^#[0-9a-f]{6}$/i.test(clean(props.accent)) ? clean(props.accent) : '#0f766e';
  const logo = /^https:\/\/\S+$/.test(clean(props.logoUrl)) ? clean(props.logoUrl) : '';
  const first = clean(props.name).split(/\s+/)[0] ?? '';
  const site = clean(props.businessWebsite);
  const rows = ([
    ['Name', props.name], ['Email', props.email], ['Phone', props.phone], ['Location', props.city],
    ['Cleaning service', props.service], ['Frequency', props.frequency],
    ['Approximate square footage', props.propertySize], ['Preferred date', props.requestedDate],
  ] as const).map(([label, value]) => [label, clean(value)] as const).filter(([, value]) => value);
  const notes = typeof props.notes === 'string' && props.notes.trim() ? props.notes : '';
  const signOff = clean(props.signOff).split('\n').map((line) => line.trim()).filter(Boolean);
  return (
    <Html lang="en" dir="ltr">
      <Head />
      <Preview>We received your estimate request and will be in touch within 1–2 business days.</Preview>
      <Body style={{ backgroundColor: '#ffffff', fontFamily: 'Arial, Helvetica, sans-serif', margin: 0 }}>
        <Container style={{ width: '100%', maxWidth: '600px', padding: '24px 20px' }}>
          <Section style={{ textAlign: 'center', paddingBottom: '12px' }}>
            {logo
              ? <Img src={logo} alt={business} width="160" style={{ margin: "0 auto", maxWidth: "160px", height: "auto" }} />
              : <Text style={{ fontSize: '22px', fontWeight: 'bold', color: accent, margin: 0 }}>{business}</Text>}
          </Section>
          <Hr style={{ borderColor: accent, borderTopWidth: '3px', margin: '0 0 24px' }} />
          <Text style={text}>{first ? `Hi ${first},` : 'Hi there,'}</Text>
          <Text style={text}>Thank you for reaching out to {business}! We appreciate the opportunity to earn your business.</Text>
          <Text style={text}>We have received your estimate request and will review the information you provided. You can expect to hear from us within 1–2 business days.</Text>
          {(rows.length > 0 || notes) && (
            <Section style={{ backgroundColor: '#f2f7f6', borderLeft: `4px solid ${accent}`, borderRadius: '6px', padding: '16px 18px', margin: '0 0 16px' }}>
              <Text style={{ ...text, fontWeight: 'bold', color: accent, margin: '0 0 10px' }}>Here's a summary of your request:</Text>
              {rows.map(([label, value]) => (
                <Text key={label} style={{ ...text, fontSize: '15px', lineHeight: '22px', margin: '0 0 6px' }}><strong>{label}:</strong> {value}</Text>
              ))}
              {notes && (<>
                <Text style={{ ...text, fontSize: '15px', lineHeight: '22px', margin: '0 0 4px' }}><strong>Additional information:</strong></Text>
                <Text style={{ ...text, fontSize: '15px', lineHeight: '22px', margin: 0, whiteSpace: 'pre-wrap' }}>{notes}</Text>
              </>)}
            </Section>
          )}
          <Text style={text}>If you have any additional information, questions or corrections, simply reply to this email.</Text>
          <Text style={text}>Please note that submitting an estimate request does not confirm a cleaning appointment.</Text>
          <Text style={text}>We look forward to speaking with you!</Text>
          <Text style={{ ...text, margin: '0 0 4px' }}>Warmly,</Text>
          {(signOff.length ? signOff : [business]).map((line, n) => (
            <Text key={n} style={{ ...text, margin: '0 0 2px', fontWeight: n === 0 ? 'bold' : 'normal' }}>{line}</Text>
          ))}
          {clean(props.businessPhone) && <Text style={{ ...text, margin: '0 0 2px' }}>{clean(props.businessPhone)}</Text>}
          {site && <Text style={{ ...text, margin: 0 }}><Link href={/^https?:\/\//i.test(site) ? site : `https://${site}`} style={{ color: accent }}>{site.replace(/^https?:\/\//i, '').replace(/\/$/, '')}</Link></Text>}
        </Container>
      </Body>
    </Html>
  );
}

export const template = {
  component: EstimateAcknowledgmentEmail,
  subject: "We've Received Your Cleaning Estimate Request!",
  displayName: 'Website estimate acknowledgment (customer)',
  previewData: {
    businessName: 'Sample Cleaning Company', accent: '#0f766e', signOff: 'The Sample Team\nSample Cleaning Company', businessPhone: '(555) 555-0100', businessWebsite: 'example.com',
    name: 'Jordan Sample', email: 'jordan@example.com', phone: '(555) 555-0142', city: 'Sampletown', service: 'Deep clean', frequency: 'Every two weeks',
    propertySize: '1,800', requestedDate: 'January 20', notes: 'Two bathrooms.\nOne friendly dog.',
  },
} satisfies TemplateEntry;
