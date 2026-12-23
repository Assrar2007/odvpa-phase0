const positives=[
 ['name-colon','Name: Priya Raghunathan','NAME'],['name-concatenated','NameAisha KhanEmail','NAME'],['name-label','First Name Dev Rao','NAME'],
 ['email-basic','Email: priya.r@example.invalid','EMAIL'],['email-plus','Contact Alice+demo@sub.example.co.uk','EMAIL'],['email-underscore','email test.user_1@example.org','EMAIL'],
 ['phone-spaced','Phone +91 98765 43210','PHONE'],['phone-compact','Call 9876543210','PHONE'],['phone-dashed','Call +91-91234-56789','PHONE'],
 ['address-colon','Ship to: 14 Brigade Road, Bengaluru 560001','ADDRESS'],['address-number','Ship to 7/18 Market Street, Pune 411001','ADDRESS'],['address-short','Ship to: 1 High Street','ADDRESS'],
 ['card-spaced','Card: 4111 1111 1111 1111','CARD'],['card-compact','4111111111111111','CARD'],['card-dashed','Card 4111-1111-1111-1111','CARD'],
 ['order-basic','Order: ORD-2026-4471','ORDER'],['order-zeroes','Order number ORD-0001-0002','ORDER'],['order-bare','ORD-9999-9999','ORDER'],
 // OCR-derived: labels glued to the previous word, case lost, an extra digit.
 // These mirror failures observed in the saved Phase 0 OCR output.
 ['name-glued-after-word','CheckoutNamePriya Raghunathan','NAME'],
 ['address-glued-after-digit','Ref 99Ship to14 Brigade Road, Pune 411001Card','ADDRESS'],
 ['address-lowercase-ocr','4ship to 7/18 Market Street, Pune 411001Card','ADDRESS'],
 ['phone-ocr-extra-digit','Phone+91 98765 432101','PHONE'],
].map(([id,text,type])=>({id,text,expected:[type]}));
const negatives=[
 ['email-word','Email settings are available in the account menu.'],
 ['email-spoken','Write to alice at example dot com.'],
 ['phone-invalid-prefix','Call +91 12345 67890.'],
 ['phone-too-short','Call 98765 4321.'],
 ['phone-random','The room number is 1234567890.'],
 ['card-bad-checksum','Card: 4111 1111 1111 1112.'],
 ['card-short','Reference 4111 1111 1111.'],
 ['order-short','Order: ORD-2026.'],
 ['date','Date: 2026-12-18.'],
 ['ordinary-name','My name is a character in a story.'],
 ['label-only','Name, email, phone, address, and card are headings.'],
 ['plain-number','There are 16 items in the cart.'],
 ['ordinary-address','The address field is empty.'],
 ['username','Username: sample-user.'],
 ['search','Search for a phone case.'],
 ['ship-substring','Relationship to the account is unclear.'],
 ['rename','Rename the file now.'],
].map(([id,text])=>({id,text,expected:[]}));
export const SYNTHETIC_CASES=[...positives,...negatives];
