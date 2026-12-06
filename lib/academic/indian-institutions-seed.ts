import 'server-only'
import IndianInstitution from '@/models/IndianInstitution'
import type { InstitutionType } from '@/models/AcademicProfile'
import type { InstitutionVerificationStatus } from '@/models/IndianInstitution'
import { INDIAN_STATES_AND_UTS, normalizeInstitutionKey } from './constants'

export { INDIAN_STATES_AND_UTS, normalizeInstitutionKey }

export interface SeedInstitutionEntry {
  name: string
  shortName?: string
  type: InstitutionType
  state: string
  city: string
  aisheCode?: string
  affiliatedUniversityName?: string
  source: string
  verificationStatus: InstitutionVerificationStatus
}

export const INDIA_INSTITUTIONS_SEED: SeedInstitutionEntry[] = [
  // Central Universities & Institutes of National Importance
  { name: 'University of Delhi', shortName: 'DU', type: 'central_university', state: 'Delhi', city: 'New Delhi', aisheCode: 'U-0120', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Jawaharlal Nehru University', shortName: 'JNU', type: 'central_university', state: 'Delhi', city: 'New Delhi', aisheCode: 'U-0109', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Jamia Millia Islamia', shortName: 'JMI', type: 'central_university', state: 'Delhi', city: 'New Delhi', aisheCode: 'U-0108', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Banaras Hindu University', shortName: 'BHU', type: 'central_university', state: 'Uttar Pradesh', city: 'Varanasi', aisheCode: 'U-0500', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Aligarh Muslim University', shortName: 'AMU', type: 'central_university', state: 'Uttar Pradesh', city: 'Aligarh', aisheCode: 'U-0496', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'University of Allahabad', shortName: 'AU', type: 'central_university', state: 'Uttar Pradesh', city: 'Prayagraj', aisheCode: 'U-0545', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'University of Hyderabad', shortName: 'UoH', type: 'central_university', state: 'Telangana', city: 'Hyderabad', aisheCode: 'U-0042', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Pondicherry University', shortName: 'PU', type: 'central_university', state: 'Puducherry', city: 'Puducherry', aisheCode: 'U-0369', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Tezpur University', shortName: 'TU', type: 'central_university', state: 'Assam', city: 'Tezpur', aisheCode: 'U-0056', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'North-Eastern Hill University', shortName: 'NEHU', type: 'central_university', state: 'Meghalaya', city: 'Shillong', aisheCode: 'U-0346', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Visva-Bharati University', shortName: 'VBU', type: 'central_university', state: 'West Bengal', city: 'Santiniketan', aisheCode: 'U-0589', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Central University of Rajasthan', shortName: 'CURAJ', type: 'central_university', state: 'Rajasthan', city: 'Ajmer', aisheCode: 'U-0396', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Central University of Punjab', shortName: 'CUPB', type: 'central_university', state: 'Punjab', city: 'Bathinda', aisheCode: 'U-0376', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Central University of Kerala', shortName: 'CUK', type: 'central_university', state: 'Kerala', city: 'Kasaragod', aisheCode: 'U-0253', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Central University of Karnataka', shortName: 'CUK', type: 'central_university', state: 'Karnataka', city: 'Kalaburagi', aisheCode: 'U-0218', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Central University of Tamil Nadu', shortName: 'CUTN', type: 'central_university', state: 'Tamil Nadu', city: 'Thiruvarur', aisheCode: 'U-0451', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Central University of Gujarat', shortName: 'CUG', type: 'central_university', state: 'Gujarat', city: 'Gandhinagar', aisheCode: 'U-0129', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Central University of Haryana', shortName: 'CUH', type: 'central_university', state: 'Haryana', city: 'Mahendragarh', aisheCode: 'U-0160', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Central University of Himachal Pradesh', shortName: 'CUHP', type: 'central_university', state: 'Himachal Pradesh', city: 'Dharamshala', aisheCode: 'U-0181', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Central University of Jharkhand', shortName: 'CUJ', type: 'central_university', state: 'Jharkhand', city: 'Ranchi', aisheCode: 'U-0202', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Central University of Odisha', shortName: 'CUO', type: 'central_university', state: 'Odisha', city: 'Koraput', aisheCode: 'U-0353', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Central University of South Bihar', shortName: 'CUSB', type: 'central_university', state: 'Bihar', city: 'Gaya', aisheCode: 'U-0064', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Central University of Jammu', shortName: 'CUJ', type: 'central_university', state: 'Jammu and Kashmir', city: 'Samba', aisheCode: 'U-0663', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'University of Ladakh', shortName: 'UOL', type: 'state_university', state: 'Ladakh', city: 'Leh', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Rajiv Gandhi University', shortName: 'RGU', type: 'central_university', state: 'Arunachal Pradesh', city: 'Doimukh', aisheCode: 'U-0045', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Manipur University', shortName: 'MU', type: 'central_university', state: 'Manipur', city: 'Imphal', aisheCode: 'U-0341', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Mizoram University', shortName: 'MZU', type: 'central_university', state: 'Mizoram', city: 'Aizawl', aisheCode: 'U-0345', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Nagaland University', shortName: 'NU', type: 'central_university', state: 'Nagaland', city: 'Lumami', aisheCode: 'U-0348', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Sikkim University', shortName: 'SU', type: 'central_university', state: 'Sikkim', city: 'Gangtok', aisheCode: 'U-0432', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },
  { name: 'Tripura University', shortName: 'TU', type: 'central_university', state: 'Tripura', city: 'Agartala', aisheCode: 'U-0493', source: 'UGC Central Universities List', verificationStatus: 'official_ugc' },

  // Institutes of National Importance (IITs, NITs, IIITs, AIIMS, IIMs)
  { name: 'Indian Institute of Technology Bombay', shortName: 'IIT Bombay', type: 'institute_of_national_importance', state: 'Maharashtra', city: 'Mumbai', aisheCode: 'U-0306', source: 'MoE / AISHE INI List', verificationStatus: 'official_aishe' },
  { name: 'Indian Institute of Technology Delhi', shortName: 'IIT Delhi', type: 'institute_of_national_importance', state: 'Delhi', city: 'New Delhi', aisheCode: 'U-0100', source: 'MoE / AISHE INI List', verificationStatus: 'official_aishe' },
  { name: 'Indian Institute of Technology Madras', shortName: 'IIT Madras', type: 'institute_of_national_importance', state: 'Tamil Nadu', city: 'Chennai', aisheCode: 'U-0456', source: 'MoE / AISHE INI List', verificationStatus: 'official_aishe' },
  { name: 'Indian Institute of Technology Kanpur', shortName: 'IIT Kanpur', type: 'institute_of_national_importance', state: 'Uttar Pradesh', city: 'Kanpur', aisheCode: 'U-0519', source: 'MoE / AISHE INI List', verificationStatus: 'official_aishe' },
  { name: 'Indian Institute of Technology Kharagpur', shortName: 'IIT Kharagpur', type: 'institute_of_national_importance', state: 'West Bengal', city: 'Kharagpur', aisheCode: 'U-0573', source: 'MoE / AISHE INI List', verificationStatus: 'official_aishe' },
  { name: 'Indian Institute of Technology Roorkee', shortName: 'IIT Roorkee', type: 'institute_of_national_importance', state: 'Uttarakhand', city: 'Roorkee', aisheCode: 'U-0560', source: 'MoE / AISHE INI List', verificationStatus: 'official_aishe' },
  { name: 'Indian Institute of Technology Guwahati', shortName: 'IIT Guwahati', type: 'institute_of_national_importance', state: 'Assam', city: 'Guwahati', aisheCode: 'U-0053', source: 'MoE / AISHE INI List', verificationStatus: 'official_aishe' },
  { name: 'Indian Institute of Technology Hyderabad', shortName: 'IIT Hyderabad', type: 'institute_of_national_importance', state: 'Telangana', city: 'Sangareddy', aisheCode: 'U-0014', source: 'MoE / AISHE INI List', verificationStatus: 'official_aishe' },
  { name: 'Indian Institute of Science', shortName: 'IISc', type: 'deemed_university', state: 'Karnataka', city: 'Bengaluru', aisheCode: 'U-0220', source: 'UGC Deemed Universities List', verificationStatus: 'official_ugc' },
  { name: 'National Institute of Technology Tiruchirappalli', shortName: 'NIT Trichy', type: 'institute_of_national_importance', state: 'Tamil Nadu', city: 'Tiruchirappalli', aisheCode: 'U-0467', source: 'MoE / AISHE INI List', verificationStatus: 'official_aishe' },
  { name: 'National Institute of Technology Karnataka', shortName: 'NITK Surathkal', type: 'institute_of_national_importance', state: 'Karnataka', city: 'Mangaluru', aisheCode: 'U-0237', source: 'MoE / AISHE INI List', verificationStatus: 'official_aishe' },
  { name: 'National Institute of Technology Warangal', shortName: 'NIT Warangal', type: 'institute_of_national_importance', state: 'Telangana', city: 'Warangal', aisheCode: 'U-0025', source: 'MoE / AISHE INI List', verificationStatus: 'official_aishe' },
  { name: 'National Institute of Technology Rourkela', shortName: 'NIT Rourkela', type: 'institute_of_national_importance', state: 'Odisha', city: 'Rourkela', aisheCode: 'U-0357', source: 'MoE / AISHE INI List', verificationStatus: 'official_aishe' },

  // Major State Universities
  { name: 'Savitribai Phule Pune University', shortName: 'SPPU', type: 'state_university', state: 'Maharashtra', city: 'Pune', aisheCode: 'U-0323', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'University of Mumbai', shortName: 'MU', type: 'state_university', state: 'Maharashtra', city: 'Mumbai', aisheCode: 'U-0318', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Anna University', shortName: 'AU', type: 'state_university', state: 'Tamil Nadu', city: 'Chennai', aisheCode: 'U-0439', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'University of Madras', shortName: 'UNOM', type: 'state_university', state: 'Tamil Nadu', city: 'Chennai', aisheCode: 'U-0488', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Visvesvaraya Technological University', shortName: 'VTU', type: 'state_university', state: 'Karnataka', city: 'Belagavi', aisheCode: 'U-0249', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Bengaluru City University', shortName: 'BCU', type: 'state_university', state: 'Karnataka', city: 'Bengaluru', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Jawaharlal Nehru Technological University Hyderabad', shortName: 'JNTUH', type: 'state_university', state: 'Telangana', city: 'Hyderabad', aisheCode: 'U-0018', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Osmania University', shortName: 'OU', type: 'state_university', state: 'Telangana', city: 'Hyderabad', aisheCode: 'U-0027', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Andhra University', shortName: 'AU', type: 'state_university', state: 'Andhra Pradesh', city: 'Visakhapatnam', aisheCode: 'U-0006', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'University of Calcutta', shortName: 'CU', type: 'state_university', state: 'West Bengal', city: 'Kolkata', aisheCode: 'U-0570', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Jadavpur University', shortName: 'JU', type: 'state_university', state: 'West Bengal', city: 'Kolkata', aisheCode: 'U-0575', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Maulana Abul Kalam Azad University of Technology', shortName: 'MAKAUT', type: 'state_university', state: 'West Bengal', city: 'Kolkata', aisheCode: 'U-0591', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Gujarat Technological University', shortName: 'GTU', type: 'state_university', state: 'Gujarat', city: 'Ahmedabad', aisheCode: 'U-0135', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Gujarat University', shortName: 'GU', type: 'state_university', state: 'Gujarat', city: 'Ahmedabad', aisheCode: 'U-0136', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'APJ Abdul Kalam Technological University', shortName: 'KTU', type: 'state_university', state: 'Kerala', city: 'Thiruvananthapuram', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'University of Kerala', shortName: 'UoK', type: 'state_university', state: 'Kerala', city: 'Thiruvananthapuram', aisheCode: 'U-0260', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Dr. A.P.J. Abdul Kalam Technical University', shortName: 'AKTU', type: 'state_university', state: 'Uttar Pradesh', city: 'Lucknow', aisheCode: 'U-0526', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'University of Lucknow', shortName: 'LU', type: 'state_university', state: 'Uttar Pradesh', city: 'Lucknow', aisheCode: 'U-0547', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Rajasthan Technical University', shortName: 'RTU', type: 'state_university', state: 'Rajasthan', city: 'Kota', aisheCode: 'U-0419', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'University of Rajasthan', shortName: 'UNIRAJ', type: 'state_university', state: 'Rajasthan', city: 'Jaipur', aisheCode: 'U-0429', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Panjab University', shortName: 'PU', type: 'state_university', state: 'Chandigarh', city: 'Chandigarh', aisheCode: 'U-0078', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Guru Gobind Singh Indraprastha University', shortName: 'GGSIPU', type: 'state_university', state: 'Delhi', city: 'New Delhi', aisheCode: 'U-0099', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Delhi Technological University', shortName: 'DTU', type: 'state_university', state: 'Delhi', city: 'New Delhi', aisheCode: 'U-0098', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Rajiv Gandhi Proudyogiki Vishwavidyalaya', shortName: 'RGPV', type: 'state_university', state: 'Madhya Pradesh', city: 'Bhopal', aisheCode: 'U-0286', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Goa University', shortName: 'GU', type: 'state_university', state: 'Goa', city: 'Taleigao', aisheCode: 'U-0123', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Patna University', shortName: 'PU', type: 'state_university', state: 'Bihar', city: 'Patna', aisheCode: 'U-0072', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Pt. Ravishankar Shukla University', shortName: 'PRSU', type: 'state_university', state: 'Chhattisgarh', city: 'Raipur', aisheCode: 'U-0092', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Kurukshetra University', shortName: 'KUK', type: 'state_university', state: 'Haryana', city: 'Kurukshetra', aisheCode: 'U-0164', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Himachal Pradesh University', shortName: 'HPU', type: 'state_university', state: 'Himachal Pradesh', city: 'Shimla', aisheCode: 'U-0183', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Ranchi University', shortName: 'RU', type: 'state_university', state: 'Jharkhand', city: 'Ranchi', aisheCode: 'U-0208', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Utkal University', shortName: 'UU', type: 'state_university', state: 'Odisha', city: 'Bhubaneswar', aisheCode: 'U-0364', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },
  { name: 'Kumaun University', shortName: 'KU', type: 'state_university', state: 'Uttarakhand', city: 'Nainital', aisheCode: 'U-0562', source: 'UGC State Universities List', verificationStatus: 'official_ugc' },

  // Major Private & Deemed-to-be Universities
  { name: 'Vellore Institute of Technology', shortName: 'VIT', type: 'deemed_university', state: 'Tamil Nadu', city: 'Vellore', aisheCode: 'U-0490', source: 'UGC Deemed Universities List', verificationStatus: 'official_ugc' },
  { name: 'SRM Institute of Science and Technology', shortName: 'SRMIST', type: 'deemed_university', state: 'Tamil Nadu', city: 'Chennai', aisheCode: 'U-0473', source: 'UGC Deemed Universities List', verificationStatus: 'official_ugc' },
  { name: 'Birla Institute of Technology and Science, Pilani', shortName: 'BITS Pilani', type: 'deemed_university', state: 'Rajasthan', city: 'Pilani', aisheCode: 'U-0391', source: 'UGC Deemed Universities List', verificationStatus: 'official_ugc' },
  { name: 'Manipal Academy of Higher Education', shortName: 'MAHE', type: 'deemed_university', state: 'Karnataka', city: 'Manipal', aisheCode: 'U-0234', source: 'UGC Deemed Universities List', verificationStatus: 'official_ugc' },
  { name: 'Amrita Vishwa Vidyapeetham', shortName: 'Amrita', type: 'deemed_university', state: 'Tamil Nadu', city: 'Coimbatore', aisheCode: 'U-0436', source: 'UGC Deemed Universities List', verificationStatus: 'official_ugc' },
  { name: 'Symbiosis International (Deemed University)', shortName: 'SIU', type: 'deemed_university', state: 'Maharashtra', city: 'Pune', aisheCode: 'U-0329', source: 'UGC Deemed Universities List', verificationStatus: 'official_ugc' },
  { name: 'Amity University Uttar Pradesh', shortName: 'Amity Noida', type: 'private_university', state: 'Uttar Pradesh', city: 'Noida', aisheCode: 'U-0497', source: 'UGC Private Universities List', verificationStatus: 'official_ugc' },
  { name: 'Lovely Professional University', shortName: 'LPU', type: 'private_university', state: 'Punjab', city: 'Phagwara', aisheCode: 'U-0379', source: 'UGC Private Universities List', verificationStatus: 'official_ugc' },
  { name: 'Christ (Deemed to be University)', shortName: 'CHRIST', type: 'deemed_university', state: 'Karnataka', city: 'Bengaluru', aisheCode: 'U-0217', source: 'UGC Deemed Universities List', verificationStatus: 'official_ugc' },
  { name: 'Ashoka University', shortName: 'Ashoka', type: 'private_university', state: 'Haryana', city: 'Sonipat', source: 'UGC Private Universities List', verificationStatus: 'official_ugc' },
  { name: 'Shiv Nadar University', shortName: 'SNU', type: 'private_university', state: 'Uttar Pradesh', city: 'Greater Noida', source: 'UGC Private Universities List', verificationStatus: 'official_ugc' },
  { name: 'Chandigarh University', shortName: 'CU', type: 'private_university', state: 'Punjab', city: 'Mohali', source: 'UGC Private Universities List', verificationStatus: 'official_ugc' },
  { name: 'Kalinga Institute of Industrial Technology', shortName: 'KIIT', type: 'deemed_university', state: 'Odisha', city: 'Bhubaneswar', aisheCode: 'U-0356', source: 'UGC Deemed Universities List', verificationStatus: 'official_ugc' },

  // Representative Affiliated & Autonomous Colleges (linked to Parent Universities)
  { name: 'St. Stephen\'s College', shortName: 'SSC', type: 'affiliated_college', state: 'Delhi', city: 'New Delhi', aisheCode: 'C-6388', affiliatedUniversityName: 'University of Delhi', source: 'AISHE College Directory', verificationStatus: 'official_aishe' },
  { name: 'Hindu College', shortName: 'Hindu', type: 'affiliated_college', state: 'Delhi', city: 'New Delhi', aisheCode: 'C-6405', affiliatedUniversityName: 'University of Delhi', source: 'AISHE College Directory', verificationStatus: 'official_aishe' },
  { name: 'Shri Ram College of Commerce', shortName: 'SRCC', type: 'affiliated_college', state: 'Delhi', city: 'New Delhi', aisheCode: 'C-6399', affiliatedUniversityName: 'University of Delhi', source: 'AISHE College Directory', verificationStatus: 'official_aishe' },
  { name: 'Miranda House', shortName: 'MH', type: 'affiliated_college', state: 'Delhi', city: 'New Delhi', aisheCode: 'C-6396', affiliatedUniversityName: 'University of Delhi', source: 'AISHE College Directory', verificationStatus: 'official_aishe' },
  { name: 'COEP Technological University / College of Engineering Pune', shortName: 'COEP', type: 'autonomous_college', state: 'Maharashtra', city: 'Pune', aisheCode: 'C-41579', affiliatedUniversityName: 'Savitribai Phule Pune University', source: 'AISHE / UGC Autonomous Colleges List', verificationStatus: 'official_aishe' },
  { name: 'Pune Institute of Computer Technology', shortName: 'PICT', type: 'affiliated_college', state: 'Maharashtra', city: 'Pune', aisheCode: 'C-41913', affiliatedUniversityName: 'Savitribai Phule Pune University', source: 'AISHE College Directory', verificationStatus: 'official_aishe' },
  { name: 'Veermata Jijabai Technological Institute', shortName: 'VJTI', type: 'autonomous_college', state: 'Maharashtra', city: 'Mumbai', aisheCode: 'C-34167', affiliatedUniversityName: 'University of Mumbai', source: 'AISHE / UGC Autonomous Colleges List', verificationStatus: 'official_aishe' },
  { name: 'St. Xavier\'s College, Mumbai', shortName: 'SXC', type: 'autonomous_college', state: 'Maharashtra', city: 'Mumbai', aisheCode: 'C-33519', affiliatedUniversityName: 'University of Mumbai', source: 'AISHE / UGC Autonomous Colleges List', verificationStatus: 'official_aishe' },
  { name: 'PSG College of Technology', shortName: 'PSG Tech', type: 'autonomous_college', state: 'Tamil Nadu', city: 'Coimbatore', aisheCode: 'C-37013', affiliatedUniversityName: 'Anna University', source: 'AISHE / UGC Autonomous Colleges List', verificationStatus: 'official_aishe' },
  { name: 'College of Engineering, Guindy', shortName: 'CEG', type: 'affiliated_college', state: 'Tamil Nadu', city: 'Chennai', aisheCode: 'C-25072', affiliatedUniversityName: 'Anna University', source: 'AISHE College Directory', verificationStatus: 'official_aishe' },
  { name: 'Loyola College, Chennai', shortName: 'Loyola', type: 'autonomous_college', state: 'Tamil Nadu', city: 'Chennai', aisheCode: 'C-43997', affiliatedUniversityName: 'University of Madras', source: 'AISHE / UGC Autonomous Colleges List', verificationStatus: 'official_aishe' },
  { name: 'RV College of Engineering', shortName: 'RVCE', type: 'autonomous_college', state: 'Karnataka', city: 'Bengaluru', aisheCode: 'C-1269', affiliatedUniversityName: 'Visvesvaraya Technological University', source: 'AISHE / UGC Autonomous Colleges List', verificationStatus: 'official_aishe' },
  { name: 'BMS College of Engineering', shortName: 'BMSCE', type: 'autonomous_college', state: 'Karnataka', city: 'Bengaluru', aisheCode: 'C-1337', affiliatedUniversityName: 'Visvesvaraya Technological University', source: 'AISHE / UGC Autonomous Colleges List', verificationStatus: 'official_aishe' },
  { name: 'St. Xavier\'s College, Kolkata', shortName: 'SXUK / SXC', type: 'autonomous_college', state: 'West Bengal', city: 'Kolkata', aisheCode: 'C-11938', affiliatedUniversityName: 'University of Calcutta', source: 'AISHE / UGC Autonomous Colleges List', verificationStatus: 'official_aishe' },
  { name: 'Heritage Institute of Technology', shortName: 'HITK', type: 'autonomous_college', state: 'West Bengal', city: 'Kolkata', aisheCode: 'C-6230', affiliatedUniversityName: 'Maulana Abul Kalam Azad University of Technology', source: 'AISHE / UGC Autonomous Colleges List', verificationStatus: 'official_aishe' },
  { name: 'L.D. College of Engineering', shortName: 'LDCE', type: 'affiliated_college', state: 'Gujarat', city: 'Ahmedabad', aisheCode: 'C-434', affiliatedUniversityName: 'Gujarat Technological University', source: 'AISHE College Directory', verificationStatus: 'official_aishe' },
  { name: 'College of Engineering Trivandrum', shortName: 'CET', type: 'affiliated_college', state: 'Kerala', city: 'Thiruvananthapuram', aisheCode: 'C-43708', affiliatedUniversityName: 'APJ Abdul Kalam Technological University', source: 'AISHE College Directory', verificationStatus: 'official_aishe' },
  { name: 'Chaitanya Bharathi Institute of Technology', shortName: 'CBIT', type: 'autonomous_college', state: 'Telangana', city: 'Hyderabad', aisheCode: 'C-19532', affiliatedUniversityName: 'Osmania University', source: 'AISHE / UGC Autonomous Colleges List', verificationStatus: 'official_aishe' },
  { name: 'Jawaharlal Nehru Technological University College of Engineering Hyderabad', shortName: 'JNTUH UCESTH', type: 'affiliated_college', state: 'Telangana', city: 'Hyderabad', affiliatedUniversityName: 'Jawaharlal Nehru Technological University Hyderabad', source: 'AISHE College Directory', verificationStatus: 'official_aishe' },
  { name: 'Jawaharlal Nehru Rajkeeya Mahavidyalaya', shortName: 'JNRM', type: 'affiliated_college', state: 'Andaman and Nicobar Islands', city: 'Sri Vijaya Puram', affiliatedUniversityName: 'Pondicherry University', source: 'AISHE College Directory', verificationStatus: 'official_aishe' },
]

let seededPromise: Promise<void> | null = null

/**
 * Ensures the IndianInstitution collection has the baseline official UGC/AISHE dataset.
 * Uses normalizedKey upsert so existing admin edits or additions are never overwritten.
 */
export async function ensureIndianInstitutionsSeeded(): Promise<void> {
  if (seededPromise) return seededPromise
  seededPromise = (async () => {
    try {
      const existingCount = await IndianInstitution.estimatedDocumentCount()
      if (existingCount >= INDIA_INSTITUTIONS_SEED.length) return

      // Upsert universities first so colleges can link affiliatedUniversityId
      const uniMap = new Map<string, string>()
      for (const entry of INDIA_INSTITUTIONS_SEED) {
        if (entry.type === 'affiliated_college' || entry.type === 'autonomous_college') continue
        const key = normalizeInstitutionKey(entry.name, entry.state, entry.city, entry.type)
        const doc = await IndianInstitution.findOneAndUpdate(
          { normalizedKey: key },
          {
            $setOnInsert: {
              ...entry,
              country: 'India',
              isActive: true,
              normalizedKey: key,
            },
          },
          { upsert: true, new: true },
        ).lean()
        if (doc?._id) uniMap.set(entry.name, String(doc._id))
      }

      for (const entry of INDIA_INSTITUTIONS_SEED) {
        if (entry.type !== 'affiliated_college' && entry.type !== 'autonomous_college') continue
        const key = normalizeInstitutionKey(entry.name, entry.state, entry.city, entry.type)
        const parentId = entry.affiliatedUniversityName ? uniMap.get(entry.affiliatedUniversityName) ?? null : null
        await IndianInstitution.findOneAndUpdate(
          { normalizedKey: key },
          {
            $setOnInsert: {
              ...entry,
              affiliatedUniversityId: parentId,
              country: 'India',
              isActive: true,
              normalizedKey: key,
            },
          },
          { upsert: true, new: true },
        )
      }
    } catch (err) {
      seededPromise = null
      console.error('[ensureIndianInstitutionsSeeded]', err)
    }
  })()
  return seededPromise
}
