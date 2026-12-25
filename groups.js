// Splits the photo names into the three final-list groups.
export function groups(names, sister, brother) {
  return {
    both: names.filter(n => sister[n] && brother[n]),
    sister: names.filter(n => sister[n] && !brother[n]),
    brother: names.filter(n => !sister[n] && brother[n]),
  };
}
