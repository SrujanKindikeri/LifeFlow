export const INDIAN_STATES_AND_UTS = [
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
  'Andaman and Nicobar Islands',
  'Chandigarh',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi',
  'Jammu and Kashmir',
  'Ladakh',
  'Lakshadweep',
  'Puducherry',
] as const

export type AcademicInstitutionType =
  | 'central_university'
  | 'state_university'
  | 'private_university'
  | 'deemed_university'
  | 'institute_of_national_importance'
  | 'autonomous_college'
  | 'affiliated_college'
  | 'other'

export const INSTITUTION_TYPE_OPTIONS: Array<{ value: AcademicInstitutionType; label: string }> = [
  { value: 'central_university', label: 'Central University' },
  { value: 'state_university', label: 'State University' },
  { value: 'private_university', label: 'Private University' },
  { value: 'deemed_university', label: 'Deemed-to-be University' },
  { value: 'institute_of_national_importance', label: 'Institute of National Importance (IIT/NIT/IIIT)' },
  { value: 'autonomous_college', label: 'Autonomous College' },
  { value: 'affiliated_college', label: 'Affiliated College' },
  { value: 'other', label: 'Other Institution' },
]

export function normalizeInstitutionKey(name: string, state: string, city = '', type = ''): string {
  return `${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}|${state.trim().toLowerCase()}|${city.trim().toLowerCase()}|${type.trim().toLowerCase()}`
}
