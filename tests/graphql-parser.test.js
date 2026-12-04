'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  resolvePhotoUrl,
  extractCarouselsFromGraphQL,
  extractAdPostIdsFromGraphQL,
  extractQuoteLinksFromGraphQL
} = require('../src/graphql-parser.js');

test('resolvePhotoUrl upgrades name=orig and detects format query param or extension', () => {
  const pngQuery = resolvePhotoUrl('https://pbs.twimg.com/media/Abc123?format=png&name=small');
  assert.equal(pngQuery.url, 'https://pbs.twimg.com/media/Abc123?format=png&name=orig');
  assert.equal(pngQuery.extension, 'png');

  const jpgPath = resolvePhotoUrl('https://pbs.twimg.com/media/Example1.jpg');
  assert.equal(jpgPath.url, 'https://pbs.twimg.com/media/Example1.jpg?name=orig');
  assert.equal(jpgPath.extension, 'jpg');
});

test('extractCarouselsFromGraphQL extracts mixed photo, highest-bitrate video, and animated_gif', () => {
  const sampleResponse = {
    data: {
      home: {
        home_timeline_urt: {
          instructions: [
            {
              entries: [
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          __typename: 'Tweet',
                          rest_id: '1894520193847562001',
                          core: {
                            user_results: {
                              result: {
                                rest_id: '123456789',
                                legacy: {
                                  screen_name: 'handle_name',
                                  name: 'Display Name'
                                }
                              }
                            }
                          },
                          legacy: {
                            full_text: 'Full text of the post...',
                            created_at: 'Mon Dec 01 14:22:00 +0000 2026',
                            extended_entities: {
                              media: [
                                {
                                  type: 'photo',
                                  media_url_https: 'https://pbs.twimg.com/media/Example1.jpg',
                                  original_info: { width: 2048, height: 1365 }
                                },
                                {
                                  type: 'video',
                                  video_info: {
                                    variants: [
                                      {
                                        content_type: 'application/x-mpegURL',
                                        url: 'https://video.twimg.com/ext_tw_video/1/pl/master.m3u8'
                                      },
                                      {
                                        content_type: 'video/mp4',
                                        bitrate: 832000,
                                        url: 'https://video.twimg.com/ext_tw_video/1/vid/640x360/low.mp4'
                                      },
                                      {
                                        content_type: 'video/mp4',
                                        bitrate: 2176000,
                                        url: 'https://video.twimg.com/ext_tw_video/1/vid/1080x1920/high.mp4'
                                      }
                                    ]
                                  }
                                },
                                {
                                  type: 'animated_gif',
                                  video_info: {
                                    variants: [
                                      {
                                        content_type: 'video/mp4',
                                        bitrate: 0,
                                        url: 'https://video.twimg.com/tweet_video/Example3.mp4'
                                      }
                                    ]
                                  }
                                }
                              ]
                            }
                          }
                        }
                      }
                    }
                  }
                }
              ]
            }
          ]
        }
      }
    }
  };

  const payloads = extractCarouselsFromGraphQL(sampleResponse);
  assert.equal(payloads.length, 1);

  const p = payloads[0];
  assert.equal(p.postId, '1894520193847562001');
  assert.equal(p.postUrl, 'https://x.com/handle_name/status/1894520193847562001');
  assert.deepEqual(p.author, {
    handle: 'handle_name',
    displayName: 'Display Name',
    userId: '123456789'
  });
  assert.equal(p.createdAt, '2026-12-01T14:22:00.000Z');
  assert.equal(p.slideCount, 3);
  assert.deepEqual(p.slides[0], {
    index: 1,
    type: 'photo',
    url: 'https://pbs.twimg.com/media/Example1.jpg?name=orig',
    extension: 'jpg',
    width: 2048,
    height: 1365
  });
  assert.equal(p.slides[1].url, 'https://video.twimg.com/ext_tw_video/1/vid/1080x1920/high.mp4');
  assert.equal(p.slides[1].bitrate, 2176000);
  assert.equal(p.slides[2].type, 'animated_gif');
  assert.equal(p.slides[2].bitrate, 0);
});

test('handles TweetWithVisibilityResults, user.core, note_tweet, HLS-only, and nested quote tweets cleanly', () => {
  const response = {
    tweetResult: {
      result: {
        __typename: 'TweetWithVisibilityResults',
        tweet: {
          rest_id: '999',
          core: {
            user_results: {
              result: {
                rest_id: '11',
                core: {
                  screen_name: 'outer_user',
                  name: 'Outer User'
                }
              }
            }
          },
          note_tweet: {
            note_tweet_results: {
              result: { text: 'Full long-form note caption' }
            }
          },
          legacy: {
            full_text: 'Truncated...',
            created_at: 'Tue Dec 02 01:00:00 +0000 2026',
            extended_entities: {
              media: [
                {
                  type: 'video',
                  video_info: {
                    variants: [
                      {
                        content_type: 'application/x-mpegURL',
                        url: 'https://video.twimg.com/amplify_video/hls/only.m3u8'
                      }
                    ]
                  }
                }
              ]
            }
          },
          quoted_status_result: {
            result: {
              rest_id: '888',
              core: {
                user_results: {
                  result: {
                    rest_id: '22',
                    legacy: {
                      screen_name: 'quoted_user',
                      name: 'Quoted User'
                    }
                  }
                }
              },
              legacy: {
                full_text: 'Quoted text',
                extended_entities: {
                  media: [
                    { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/Q1.jpg' },
                    { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/Q2.png' }
                  ]
                }
              }
            }
          }
        }
      }
    }
  };

  const payloads = extractCarouselsFromGraphQL(response);
  assert.equal(payloads.length, 2);

  const outer = payloads.find((p) => p.postId === '999');
  const quoted = payloads.find((p) => p.postId === '888');

  assert.equal(outer.author.handle, 'outer_user');
  assert.equal(outer.caption, 'Full long-form note caption');
  assert.equal(outer.slides[0].requiresHls, true);
  assert.equal(outer.slides[0].extension, 'm3u8');

  assert.equal(quoted.author.handle, 'quoted_user');
  assert.equal(quoted.slideCount, 2);
  assert.equal(quoted.slides[1].extension, 'png');
});

test('extracts multi-slide unified_card carousels when extended_entities is absent', () => {
  const unifiedCard = {
    components: ['slide_a', 'slide_b'],
    component_objects: {
      slide_a: { data: { media_id: '3_100' } },
      slide_b: { data: { media_id: '3_200' } }
    },
    media_entities: {
      '3_100': { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/Card1.jpg' },
      '3_200': { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/Card2.jpg' }
    }
  };

  const response = {
    rest_id: '555',
    core: {
      user_results: {
        result: { rest_id: '55', legacy: { screen_name: 'card_author', name: 'Card' } }
      }
    },
    legacy: { full_text: 'Card post' },
    card: {
      legacy: {
        binding_values: [
          { key: 'unified_card', value: { string_value: JSON.stringify(unifiedCard) } }
        ]
      }
    }
  };

  const payloads = extractCarouselsFromGraphQL(response);
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].slideCount, 2);
  assert.equal(payloads[0].slides[0].url, 'https://pbs.twimg.com/media/Card1.jpg?name=orig');
  assert.equal(payloads[0].slides[1].url, 'https://pbs.twimg.com/media/Card2.jpg?name=orig');
});

test('extractAdPostIdsFromGraphQL identifies promoted entries while ignoring organic tweets', () => {
  const response = {
    instructions: [
      {
        entries: [
          {
            content: {
              itemContent: {
                tweet_results: {
                  result: { rest_id: '111', legacy: { full_text: 'Organic post' } }
                }
              }
            }
          },
          {
            content: {
              itemContent: {
                promotedMetadata: { impressionId: 'imp_1', advertiserId: 'adv_1' },
                tweet_results: {
                  result: {
                    __typename: 'TweetWithVisibilityResults',
                    tweet: { rest_id: '222', legacy: { full_text: 'Buy something' } }
                  }
                }
              }
            }
          },
          {
            content: {
              itemContent: {
                socialContext: { type: 'TimelineGeneralContext', contextType: 'Boosted', text: 'Boosted' },
                tweet_results: {
                  result: { rest_id: '333', legacy: { full_text: 'Boosted post' } }
                }
              }
            }
          }
        ]
      }
    ]
  };

  assert.deepEqual(extractAdPostIdsFromGraphQL(response), ['222', '333']);
});

test('extracts single-video posts at highest MP4 bitrate separately from single animated_gif posts', () => {
  const response = {
    instructions: [
      {
        entries: [
          {
            content: {
              itemContent: {
                tweet_results: {
                  result: {
                    rest_id: '701',
                    core: {
                      user_results: {
                        result: {
                          rest_id: '71',
                          legacy: { screen_name: 'video_author', name: 'Video Author' }
                        }
                      }
                    },
                    legacy: {
                      full_text: 'Single video post',
                      created_at: 'Wed Dec 03 08:00:00 +0000 2026',
                      extended_entities: {
                        media: [
                          {
                            type: 'video',
                            original_info: { width: 1280, height: 720 },
                            video_info: {
                              variants: [
                                {
                                  content_type: 'application/x-mpegURL',
                                  url: 'https://video.twimg.com/ext_tw_video/701/pl/master.m3u8'
                                },
                                {
                                  content_type: 'video/mp4',
                                  bitrate: 632000,
                                  url: 'https://video.twimg.com/ext_tw_video/701/vid/640x360/med.mp4'
                                },
                                {
                                  content_type: 'video/mp4',
                                  bitrate: 2176000,
                                  url: 'https://video.twimg.com/ext_tw_video/701/vid/1280x720/hd.mp4'
                                }
                              ]
                            }
                          }
                        ]
                      }
                    }
                  }
                }
              }
            }
          },
          {
            content: {
              itemContent: {
                tweet_results: {
                  result: {
                    rest_id: '702',
                    core: {
                      user_results: {
                        result: {
                          rest_id: '72',
                          legacy: { screen_name: 'gif_author', name: 'GIF Author' }
                        }
                      }
                    },
                    legacy: {
                      full_text: 'Single GIF post',
                      extended_entities: {
                        media: [
                          {
                            type: 'animated_gif',
                            video_info: {
                              variants: [
                                {
                                  content_type: 'video/mp4',
                                  bitrate: 0,
                                  url: 'https://video.twimg.com/tweet_video/702.mp4'
                                }
                              ]
                            }
                          }
                        ]
                      }
                    }
                  }
                }
              }
            }
          }
        ]
      }
    ]
  };

  const payloads = extractCarouselsFromGraphQL(response);
  assert.equal(payloads.length, 2);

  const videoPost = payloads.find((p) => p.postId === '701');
  const gifPost = payloads.find((p) => p.postId === '702');

  assert.equal(videoPost.slideCount, 1);
  assert.deepEqual(videoPost.slides[0], {
    index: 1,
    type: 'video',
    url: 'https://video.twimg.com/ext_tw_video/701/vid/1280x720/hd.mp4',
    extension: 'mp4',
    bitrate: 2176000,
    width: 1280,
    height: 720
  });

  assert.equal(gifPost.slideCount, 1);
  assert.equal(gifPost.slides[0].type, 'animated_gif');
});

test('extractQuoteLinksFromGraphQL links media-less outer quote tweets to quoted video posts', () => {
  const response = {
    data: {
      home: {
        home_timeline_urt: {
          instructions: [
            {
              entries: [
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          __typename: 'Tweet',
                          rest_id: '2000',
                          core: {
                            user_results: {
                              result: {
                                rest_id: '20',
                                core: { screen_name: 'durov', name: 'Pavel Durov' }
                              }
                            }
                          },
                          legacy: {
                            full_text: 'Deepfake. Those are my warm-up weights.',
                            quoted_status_id_str: '1000'
                          },
                          quoted_status_result: {
                            result: {
                              __typename: 'TweetWithVisibilityResults',
                              tweet: {
                                rest_id: '1000',
                                core: {
                                  user_results: {
                                    result: {
                                      rest_id: '10',
                                      core: { screen_name: 'baldshaams', name: 'baldshaams' }
                                    }
                                  }
                                },
                                legacy: {
                                  full_text: 'Lifting weights https://t.co/abc',
                                  extended_entities: {
                                    media: [
                                      {
                                        type: 'video',
                                        source_status_id_str: '900',
                                        source_user_id_str: '9',
                                        original_info: { width: 1280, height: 720 },
                                        video_info: {
                                          variants: [
                                            {
                                              content_type: 'video/mp4',
                                              bitrate: 2176000,
                                              url: 'https://video.twimg.com/ext_tw_video/900/vid/1280x720/hd.mp4'
                                            }
                                          ]
                                        }
                                      }
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                },
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          rest_id: '3000',
                          legacy: {
                            full_text: 'Quote with id fallback only',
                            quoted_status_id_str: '3001'
                          }
                        }
                      }
                    }
                  }
                }
              ]
            }
          ]
        }
      }
    }
  };

  const payloads = extractCarouselsFromGraphQL(response);
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].postId, '1000');
  assert.equal(payloads[0].author.handle, 'baldshaams');
  assert.equal(payloads[0].slides[0].type, 'video');
  assert.equal(payloads[0].slides[0].url, 'https://video.twimg.com/ext_tw_video/900/vid/1280x720/hd.mp4');

  const quoteLinks = extractQuoteLinksFromGraphQL(response);
  assert.deepEqual(quoteLinks, {
    '2000': '1000',
    '3000': '3001'
  });
});
