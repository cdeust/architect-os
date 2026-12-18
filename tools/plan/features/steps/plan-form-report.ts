// The broken copies of the words of report.md in the Plan form (intent-form.feature): the report of a step after its
// reviews (journal, §287). Each names one defect the schema of the form must refuse.

/** Breaks `copy`, a parsed copy of `tools/plan/plan-form.json`, with `defect`; false when the defect is not the report's. */
export function breakReport(copy: any, defect: string): boolean {
  switch (defect) {
    case 'missing report':
      delete copy.report;
      return true;
    case 'report with six parts':
      copy.report.sections.pop();
      return true;
    case 'report part unknown':
      copy.report.sections[0].key = 'summary';
      return true;
    case 'report duplicate part':
      copy.report.sections[1].key = copy.report.sections[0].key;
      return true;
    case 'report duplicate title':
      copy.report.sections[1].title = copy.report.sections[0].title;
      return true;
    case 'report lead with HTML':
      copy.report.sections[0].lead = 'Read <b>this</b> first.';
      return true;
    case 'report without limits':
      copy.report.limits = [];
      return true;
    case 'report limit with a link':
      copy.report.limits[0] = 'Read [this](http://e.test) first.';
      return true;
    case 'report quoted sentence on two lines':
      copy.report.quoted = 'One line.\nTwo lines.';
      return true;
    case 'report without terms':
      copy.report.terms = [];
      return true;
    case 'report term already in the glossary':
      copy.report.terms.push({ ...copy.glossary.terms[0] });
      return true;
  }
  return false;
}
