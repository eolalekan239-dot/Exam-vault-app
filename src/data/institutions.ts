/**
 * Schools in the School Hub. The app stores only links, never the sites themselves,
 * and opens them in the in-app browser.
 *
 * Only main websites are listed unless a school's student portal address is well known.
 * School links change often: check them against each school's official site and update
 * them here. Students can report a broken link from the School Hub ("Fix a link").
 */
export type InstitutionType = 'university' | 'polytechnic' | 'college-of-education';

export type Institution = {
  id: string;
  shortName: string;
  name: string;
  city: string;
  type: InstitutionType;
  website: string;
  /** Student portal (login, course registration and results usually live here). */
  portal?: string;
};

const u = (
  id: string,
  shortName: string,
  name: string,
  city: string,
  website: string,
  portal?: string,
): Institution => ({ id, shortName, name, city, type: 'university', website, portal });

export const INSTITUTIONS: Institution[] = [
  u('unilag', 'UNILAG', 'University of Lagos', 'Lagos', 'https://unilag.edu.ng', 'https://studentportal.unilag.edu.ng'),
  u('ui', 'UI', 'University of Ibadan', 'Ibadan', 'https://ui.edu.ng'),
  u('oau', 'OAU', 'Obafemi Awolowo University', 'Ile-Ife', 'https://oauife.edu.ng', 'https://eportal.oauife.edu.ng'),
  u('unn', 'UNN', 'University of Nigeria, Nsukka', 'Nsukka', 'https://unn.edu.ng', 'https://unnportal.unn.edu.ng'),
  u('abu', 'ABU', 'Ahmadu Bello University', 'Zaria', 'https://abu.edu.ng'),
  u('unilorin', 'UNILORIN', 'University of Ilorin', 'Ilorin', 'https://unilorin.edu.ng', 'https://uilugportal.unilorin.edu.ng'),
  u('uniben', 'UNIBEN', 'University of Benin', 'Benin City', 'https://uniben.edu'),
  u('lasu', 'LASU', 'Lagos State University', 'Ojo, Lagos', 'https://lasu.edu.ng'),
  u('futa', 'FUTA', 'Federal University of Technology, Akure', 'Akure', 'https://futa.edu.ng'),
  u('unizik', 'UNIZIK', 'Nnamdi Azikiwe University', 'Awka', 'https://unizik.edu.ng'),
  u('uniport', 'UNIPORT', 'University of Port Harcourt', 'Port Harcourt', 'https://uniport.edu.ng'),
  u('unical', 'UNICAL', 'University of Calabar', 'Calabar', 'https://unical.edu.ng'),
  u('buk', 'BUK', 'Bayero University Kano', 'Kano', 'https://buk.edu.ng'),
  u('unijos', 'UNIJOS', 'University of Jos', 'Jos', 'https://unijos.edu.ng'),
  u('futminna', 'FUTMINNA', 'Federal University of Technology, Minna', 'Minna', 'https://futminna.edu.ng'),
  u('funaab', 'FUNAAB', 'Federal University of Agriculture, Abeokuta', 'Abeokuta', 'https://funaab.edu.ng'),
  u('lautech', 'LAUTECH', 'Ladoke Akintola University of Technology', 'Ogbomoso', 'https://lautech.edu.ng'),
  u('covenant', 'CU', 'Covenant University', 'Ota', 'https://covenantuniversity.edu.ng'),
  u('fulokoja', 'FUL', 'Federal University Lokoja', 'Lokoja', 'https://fulokoja.edu.ng'),
  {
    id: 'yabatech',
    shortName: 'YABATECH',
    name: 'Yaba College of Technology',
    city: 'Lagos',
    type: 'polytechnic',
    website: 'https://yabatech.edu.ng',
  },
  {
    id: 'auchi',
    shortName: 'AUCHI POLY',
    name: 'Auchi Polytechnic',
    city: 'Auchi',
    type: 'polytechnic',
    website: 'https://auchipoly.edu.ng',
  },
  {
    id: 'polyibadan',
    shortName: 'POLY IBADAN',
    name: 'The Polytechnic, Ibadan',
    city: 'Ibadan',
    type: 'polytechnic',
    website: 'https://polyibadan.edu.ng',
  },
  {
    id: 'fpi',
    shortName: 'FED POLY ILARO',
    name: 'Federal Polytechnic, Ilaro',
    city: 'Ilaro',
    type: 'polytechnic',
    website: 'https://federalpolyilaro.edu.ng',
  },
  {
    id: 'aocoed',
    shortName: 'AOCOED',
    name: 'Adeniran Ogunsanya College of Education',
    city: 'Otto/Ijanikin, Lagos',
    type: 'college-of-education',
    website: 'https://aocoed.edu.ng',
  },
];

export function getInstitution(id: string | undefined) {
  return INSTITUTIONS.find((school) => school.id === id);
}

export const INSTITUTION_TYPE_LABEL: Record<InstitutionType, string> = {
  university: 'University',
  polytechnic: 'Polytechnic',
  'college-of-education': 'College of Education',
};
